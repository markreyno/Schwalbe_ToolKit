import hmac
import json
import os
import re
import time
import urllib.request
from dataclasses import dataclass

import jwt
from fastapi import Request
from fastapi.responses import JSONResponse

from api.admin_auth import DirectoryDenied, access_session_revoked, directory_role, token_hash, touch_access_session

TEAM_DOMAIN = re.compile(
    r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.cloudflareaccess\.com$"
)
EMAIL = re.compile(r"^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$")
_cert_fetcher = None
_cert_cache: dict[str, tuple[float, dict]] = {}


class AccessDenied(Exception):
    def __init__(self, status: int, message: str) -> None:
        self.status = status
        self.message = message


@dataclass(frozen=True)
class Identity:
    email: str
    role: str


def set_cert_fetcher(fetcher) -> None:
    global _cert_fetcher
    _cert_fetcher = fetcher


def clear_cert_cache() -> None:
    _cert_cache.clear()


def remote_auth_enabled() -> bool:
    return os.environ.get("TOOLKIT_REMOTE_AUTH") == "1"


def access_settings() -> dict[str, str]:
    return {
        "team": os.environ.get("TOOLKIT_ACCESS_TEAM", "").strip().lower(),
        "aud": os.environ.get("TOOLKIT_ACCESS_AUD", "").strip(),
        "admins": os.environ.get("TOOLKIT_ACCESS_ADMINS", ""),
        "domain": os.environ.get("TOOLKIT_ACCESS_EMPLOYEE_DOMAIN", "").strip().lower().lstrip("@"),
    }


def host_admin_token_ok(request: Request) -> bool:
    expected = os.environ.get("TOOLKIT_HOST_ADMIN_TOKEN", "")
    provided = request.headers.get("x-toolkit-host-admin", "")
    if len(expected) < 32 or len(provided) != len(expected):
        return False
    return hmac.compare_digest(expected.encode(), provided.encode())


def apply_directory(identity: Identity, token: str, request: Request) -> Identity:
    try:
        role, employee_id = directory_role(identity.email, identity.role)
    except DirectoryDenied as denied:
        raise AccessDenied(403, denied.message) from denied
    digest = token_hash(token)
    if access_session_revoked(digest):
        raise AccessDenied(401, "This sign-in has been revoked.")
    touch_access_session(identity.email, digest, employee_id, request)
    return Identity(email=identity.email, role=role)


def local_token_ok(request: Request) -> bool:
    expected = os.environ.get("TOOLKIT_LOCAL_TOKEN", "")
    provided = request.headers.get("x-toolkit-local-token", "")
    if len(expected) < 16 or len(provided) != len(expected):
        return False
    return hmac.compare_digest(expected.encode(), provided.encode())


def token_from_request(request: Request) -> str:
    header = request.headers.get("cf-access-jwt-assertion", "").strip()
    if header:
        return header
    cookie = request.headers.get("cookie", "")
    for part in cookie.split(";"):
        name, separator, value = part.strip().partition("=")
        if separator and name == "CF_Authorization":
            return value.strip()
    return ""


def fetch_cloudflare_certs(team: str) -> dict:
    if not TEAM_DOMAIN.fullmatch(team):
        raise AccessDenied(401, "Sign in through Cloudflare Access is required.")
    request = urllib.request.Request(
        f"https://{team}/cdn-cgi/access/certs",
        headers={"accept": "application/json", "user-agent": "schwalbe-toolkit"},
    )
    with urllib.request.urlopen(request, timeout=5) as response:
        payload = json.loads(response.read().decode("utf-8"))
    if not isinstance(payload, dict):
        raise AccessDenied(401, "Sign in through Cloudflare Access is required.")
    return payload


def certs_for(team: str) -> dict:
    cached = _cert_cache.get(team)
    now = time.time()
    if cached and cached[0] > now:
        return cached[1]
    payload = (_cert_fetcher or fetch_cloudflare_certs)(team)
    _cert_cache[team] = (now + 3600, payload)
    return payload


def signing_key(certs: dict, kid: str):
    keys = certs.get("keys") if isinstance(certs, dict) else None
    if not isinstance(keys, list):
        raise AccessDenied(401, "Sign in through Cloudflare Access is required.")
    for jwk in keys:
        if isinstance(jwk, dict) and jwk.get("kid") == kid:
            return jwt.algorithms.RSAAlgorithm.from_jwk(json.dumps(jwk))
    raise AccessDenied(401, "Sign in through Cloudflare Access is required.")


def role_for(email: str, settings: dict[str, str]) -> str:
    admins = {item.strip().lower() for item in re.split(r"[,;\s]+", settings["admins"]) if item.strip()}
    if email in admins:
        return "admin"
    return "employee"


def verify_token(token: str) -> Identity:
    if not token or len(token) > 8192:
        raise AccessDenied(401, "Sign in through Cloudflare Access is required.")
    settings = access_settings()
    if not TEAM_DOMAIN.fullmatch(settings["team"]) or not settings["aud"]:
        raise AccessDenied(401, "Sign in through Cloudflare Access is required.")
    try:
        header = jwt.get_unverified_header(token)
    except jwt.InvalidTokenError as exc:
        raise AccessDenied(401, "Sign in through Cloudflare Access is required.") from exc
    if header.get("alg") != "RS256" or not header.get("kid"):
        raise AccessDenied(401, "Sign in through Cloudflare Access is required.")
    try:
        key = signing_key(certs_for(settings["team"]), str(header["kid"]))
        claims = jwt.decode(
            token,
            key,
            algorithms=["RS256"],
            audience=settings["aud"],
            issuer=f"https://{settings['team']}",
            leeway=30,
            options={"require": ["exp", "nbf", "iss", "aud", "email"]},
        )
    except AccessDenied:
        raise
    except Exception as exc:
        raise AccessDenied(401, "Sign in through Cloudflare Access is required.") from exc
    email = str(claims.get("email", "")).strip().lower()
    if not EMAIL.fullmatch(email):
        raise AccessDenied(401, "Sign in through Cloudflare Access is required.")
    domain = settings["domain"]
    if not domain or not email.endswith(f"@{domain}"):
        raise AccessDenied(403, "This account is not allowed to open the toolkit.")
    return Identity(email=email, role=role_for(email, settings))


def access_decision(request: Request) -> JSONResponse | None:
    if not remote_auth_enabled():
        return None
    path = request.url.path
    if path in {"/docs", "/redoc", "/openapi.json"}:
        return JSONResponse({"error": "Not found."}, status_code=404)
    if path == "/api/health" and local_token_ok(request):
        return None
    if path.startswith("/api/admin") and host_admin_token_ok(request):
        request.state.host_admin = True
        return None
    try:
        token = token_from_request(request)
        request.state.identity = apply_directory(verify_token(token), token, request)
    except AccessDenied as denied:
        return JSONResponse({"error": denied.message}, status_code=denied.status)
    if path == "/api/admin/status" and request.state.identity.role != "admin":
        return JSONResponse({"error": "This action requires an administrator."}, status_code=403)
    return None
