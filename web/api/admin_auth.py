import hashlib
import hmac
import os
import re
import secrets
import time
from dataclasses import dataclass

from fastapi import HTTPException, Request
from psycopg.types.json import Json

from api.backup import BACKUP_ID
from api.db import connection

PERMISSIONS = (
    "services.control",
    "services.logs",
    "database.configure",
    "database.backup",
    "database.restore",
    "database.monitor",
    "remote.control",
    "employees.manage",
    "sessions.manage",
    "audit.read",
)
EMAIL = re.compile(r"^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$")
SERVICES = {"postgres", "fastapi", "tunnel"}
ACTIONS = {"start": "START", "stop": "STOP", "restart": "RESTART"}
SECRET_PARTS = ("password", "token", "secret", "verifier", "databaseurl", "database_url")
_failures: dict[str, list[float]] = {}


@dataclass
class Actor:
    email: str
    role: str
    permissions: list[str]
    employee_id: int | None = None
    session_id: int | None = None

    def public(self) -> dict:
        return {"email": self.email, "role": self.role, "permissions": self.permissions}


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    n, r, p = 2**14, 8, 1
    digest = hashlib.scrypt(password.encode(), salt=salt, n=n, r=r, p=p, dklen=32)
    return f"scrypt${n}${r}${p}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str | None) -> bool:
    if not stored:
        return False
    try:
        scheme, n, r, p, salt_hex, digest_hex = stored.split("$")
        if scheme != "scrypt":
            return False
        calc = hashlib.scrypt(
            password.encode(),
            salt=bytes.fromhex(salt_hex),
            n=int(n),
            r=int(r),
            p=int(p),
            dklen=32,
        )
        return hmac.compare_digest(calc, bytes.fromhex(digest_hex))
    except (ValueError, TypeError):
        return False


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_token() -> str:
    return secrets.token_urlsafe(32)


def clear_login_failures() -> None:
    _failures.clear()


def login_allowed(email: str) -> bool:
    now = time.time()
    recent = [stamp for stamp in _failures.get(email, []) if now - stamp < 600]
    _failures[email] = recent
    return len(recent) < 5


def login_failed(email: str) -> None:
    _failures.setdefault(email, []).append(time.time())


def public_detail(detail: dict) -> dict:
    clean: dict = {}
    for key, value in detail.items():
        lowered = key.lower()
        if any(part in lowered for part in SECRET_PARTS):
            continue
        clean[key] = public_detail(value) if isinstance(value, dict) else value
    return clean


def normalize_email(value: object) -> str:
    if not isinstance(value, str):
        raise HTTPException(400, "Enter a valid email address.")
    email = value.strip().lower()
    if not EMAIL.fullmatch(email) or len(email) > 254:
        raise HTTPException(400, "Enter a valid email address.")
    return email


def normalize_password(value: object, required: bool) -> str | None:
    if value is None or value == "":
        if required:
            raise HTTPException(400, "Use a password of at least 12 characters.")
        return None
    if not isinstance(value, str) or len(value) < 12 or len(value) > 200 or "\n" in value or "\r" in value:
        raise HTTPException(400, "Use a password of at least 12 characters.")
    return value


def normalize_name(value: object) -> str:
    if not isinstance(value, str):
        raise HTTPException(400, "Enter the employee's name.")
    name = " ".join(value.split())
    if not name or len(name) > 80:
        raise HTTPException(400, "Enter the employee's name.")
    return name


def normalize_permissions(value: object, role: str) -> list[str]:
    if role == "admin":
        return []
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > len(PERMISSIONS):
        raise HTTPException(400, "Choose permissions from the administrator list.")
    chosen: list[str] = []
    for item in value:
        if not isinstance(item, str) or item not in PERMISSIONS or item in chosen:
            raise HTTPException(400, "Choose permissions from the administrator list.")
        chosen.append(item)
    return chosen


def require_confirm(body: dict, expected: str) -> None:
    if body.get("confirm") != expected:
        raise HTTPException(400, f"Type {expected} to confirm this action.")


def json_body(body: object) -> dict:
    if not isinstance(body, dict):
        raise HTTPException(400, "Request body must be JSON.")
    return body


def _employee_permissions(conn, employee_id: int) -> list[str]:
    rows = conn.execute(
        "select permission from employee_permissions where employee_id = %s order by permission",
        (employee_id,),
    ).fetchall()
    return [row["permission"] for row in rows]


def directory_role(email: str, fallback_role: str) -> tuple[str, int | None]:
    with connection() as conn:
        row = conn.execute(
            "select id, role, revoked_at from employees where email = %s",
            (email,),
        ).fetchone()
    if row is None:
        return fallback_role, None
    if row["revoked_at"] is not None:
        raise DirectoryDenied("This account's access has been revoked.")
    return row["role"], row["id"]


class DirectoryDenied(Exception):
    def __init__(self, message: str) -> None:
        self.message = message


def access_session_revoked(digest: str) -> bool:
    with connection() as conn:
        row = conn.execute(
            "select revoked_at from admin_sessions where token_hash = %s",
            (digest,),
        ).fetchone()
    return row is not None and row["revoked_at"] is not None


def touch_access_session(email: str, digest: str, employee_id: int | None, request: Request) -> None:
    agent = request.headers.get("user-agent", "")[:200]
    ip = request.client.host if request.client else ""
    try:
        with connection() as conn:
            conn.execute(
                """insert into admin_sessions
                     (employee_id, email, token_hash, source, expires_at, user_agent, client_ip)
                   values (%s, %s, %s, 'access', now() + interval '12 hours', %s, %s)
                   on conflict (token_hash) do update
                     set last_seen_at = now()
                   where admin_sessions.revoked_at is null""",
                (employee_id, email, digest, agent, ip),
            )
    except Exception:
        return


def actor_from_email(email: str, fallback_role: str) -> Actor | None:
    with connection() as conn:
        row = conn.execute(
            "select id, role, revoked_at from employees where email = %s",
            (email,),
        ).fetchone()
        if row is None:
            if fallback_role != "admin":
                return Actor(email=email, role="employee", permissions=[])
            return Actor(email=email, role="admin", permissions=list(PERMISSIONS))
        if row["revoked_at"] is not None:
            return None
        stored = _employee_permissions(conn, row["id"]) if row["role"] != "admin" else []
    permissions = list(PERMISSIONS) if row["role"] == "admin" else stored
    return Actor(email=email, role=row["role"], permissions=permissions, employee_id=row["id"])


def session_actor(token: str) -> Actor | None:
    if not token or len(token) > 200:
        return None
    digest = token_hash(token)
    with connection() as conn:
        row = conn.execute(
            """select s.id, s.email, s.employee_id, s.revoked_at, s.expires_at <= now() as expired,
                      e.role, e.revoked_at as employee_revoked
               from admin_sessions s
               left join employees e on e.id = s.employee_id
               where s.token_hash = %s and s.source = 'password'""",
            (digest,),
        ).fetchone()
        if row is None or row["revoked_at"] is not None or row["expired"]:
            return None
        if row["employee_id"] is not None and row["employee_revoked"] is not None:
            return None
        role = row["role"] or "employee"
        stored = _employee_permissions(conn, row["employee_id"]) if row["employee_id"] and role != "admin" else []
        conn.execute("update admin_sessions set last_seen_at = now() where id = %s", (row["id"],))
    permissions = list(PERMISSIONS) if role == "admin" else stored
    return Actor(email=row["email"], role=role, permissions=permissions, employee_id=row["employee_id"], session_id=row["id"])


def presented_session_token(request: Request) -> str:
    header = request.headers.get("x-toolkit-admin-session", "").strip()
    if header:
        return header
    cookie = request.headers.get("cookie", "")
    for part in cookie.split(";"):
        name, separator, value = part.strip().partition("=")
        if separator and name == "toolkit_admin_session":
            return value.strip()
    return ""


def current_actor(request: Request) -> Actor | None:
    # Only the local Electron main process gets this per-launch credential.
    if (request.url.path.startswith("/api/admin/") and request.client
            and request.client.host in ("127.0.0.1", "::1")
            and not request.headers.get("origin") and not request.headers.get("sec-fetch-site")
            and request.headers.get("x-toolkit-desktop") == "1"):
        from api.access import host_admin_token_ok
        if host_admin_token_ok(request):
            return Actor(email="desktop@localhost", role="admin", permissions=list(PERMISSIONS))
    if getattr(request.state, "host_admin", False) or getattr(request.state, "identity", None) is None:
        actor = session_actor(presented_session_token(request))
        if actor is not None:
            return actor
    identity = getattr(request.state, "identity", None)
    if identity is None:
        return None
    return actor_from_email(identity.email, identity.role)


def require_permission(request: Request, permission: str) -> Actor:
    if permission not in PERMISSIONS:
        raise HTTPException(403, "This action requires an administrator.")
    actor = current_actor(request)
    if actor is None:
        raise HTTPException(401, "Sign in as an administrator.")
    if permission not in actor.permissions:
        raise HTTPException(403, "This action requires an administrator.")
    return actor


def write_audit(actor_email: str, action: str, target: str, detail: dict | None = None) -> None:
    with connection() as conn:
        conn.execute(
            """insert into audit_events (actor_email, action, target, detail)
               values (%s, %s, %s, %s)""",
            (actor_email, action, target[:200], Json(public_detail(detail or {}))),
        )


def active_admin_count(conn, excluding: int | None = None) -> int:
    row = conn.execute(
        """select count(*) as count from employees
           where role = 'admin' and revoked_at is null and (%s is null or id <> %s)""",
        (excluding, excluding),
    ).fetchone()
    return int(row["count"])


def employee_rows() -> list[dict]:
    with connection() as conn:
        rows = conn.execute(
            """select id, email, display_name, role, revoked_at, created_at
               from employees order by email"""
        ).fetchall()
        permissions = {
            row["id"]: _employee_permissions(conn, row["id"])
            for row in rows
            if row["role"] != "admin"
        }
    return [_employee_json(row, permissions.get(row["id"], [])) for row in rows]


def _employee_json(row: dict, permissions: list[str]) -> dict:
    return {
        "id": row["id"],
        "email": row["email"],
        "displayName": row["display_name"],
        "role": row["role"],
        "permissions": list(PERMISSIONS) if row["role"] == "admin" else permissions,
        "revoked": row["revoked_at"] is not None,
        "createdAt": row["created_at"].isoformat(),
    }


def open_password_session(email: str, employee_id: int, request: Request) -> tuple[str, Actor]:
    token = new_token()
    agent = request.headers.get("user-agent", "")[:200]
    ip = request.client.host if request.client else ""
    with connection() as conn:
        row = conn.execute(
            """insert into admin_sessions
                 (employee_id, email, token_hash, source, expires_at, user_agent, client_ip)
               values (%s, %s, %s, 'password', now() + interval '8 hours', %s, %s)
               returning id""",
            (employee_id, email, token_hash(token), agent, ip),
        ).fetchone()
        employee = conn.execute("select role from employees where id = %s", (employee_id,)).fetchone()
        stored = _employee_permissions(conn, employee_id) if employee["role"] != "admin" else []
    permissions = list(PERMISSIONS) if employee["role"] == "admin" else stored
    actor = Actor(email=email, role=employee["role"], permissions=permissions, employee_id=employee_id, session_id=row["id"])
    return token, actor


def valid_backup_id(value: object) -> str:
    if not isinstance(value, str) or not BACKUP_ID.fullmatch(value):
        raise HTTPException(404, "Backup was not found.")
    return value


def service_action(service: object, action: object) -> tuple[str, str]:
    if service not in SERVICES or action not in ACTIONS:
        raise HTTPException(404, "That service action is not available.")
    return str(service), str(action)
