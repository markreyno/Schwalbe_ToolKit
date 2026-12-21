import json
import time

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
from jwt.algorithms import RSAAlgorithm

from api.access import clear_cert_cache, set_cert_fetcher
from api.main import app

private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
public_jwk = json.loads(RSAAlgorithm.to_jwk(private_key.public_key()))
public_jwk.update({"kid": "test-key", "alg": "RS256", "use": "sig"})
other_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
TEAM = "schwalbe.cloudflareaccess.com"
AUD = "audience-tag-1"


def issue(claims=None, key=private_key, kid="test-key"):
    now = int(time.time())
    body = {
        "iss": f"https://{TEAM}",
        "aud": AUD,
        "exp": now + 300,
        "nbf": now,
        "email": "person@schwalbe.example",
        "sub": "person@schwalbe.example",
    }
    if claims:
        body.update(claims)
    return jwt.encode(body, key, algorithm="RS256", headers={"kid": kid})


@pytest.fixture
def client():
    return TestClient(app)


def certs(team):
    if team != TEAM:
        raise AssertionError(team)
    return {"keys": [public_jwk]}


@pytest.fixture(autouse=True)
def access_env(monkeypatch):
    clear_cert_cache()
    set_cert_fetcher(certs)
    monkeypatch.setenv("TOOLKIT_REMOTE_AUTH", "1")
    monkeypatch.setenv("TOOLKIT_ACCESS_TEAM", TEAM)
    monkeypatch.setenv("TOOLKIT_ACCESS_AUD", AUD)
    monkeypatch.setenv("TOOLKIT_ACCESS_ADMINS", "lead@schwalbe.example")
    monkeypatch.setenv("TOOLKIT_ACCESS_EMPLOYEE_DOMAIN", "schwalbe.example")
    monkeypatch.setenv("TOOLKIT_LOCAL_TOKEN", "a" * 32)
    yield
    clear_cert_cache()
    set_cert_fetcher(None)


def bearer(token: str) -> dict[str, str]:
    return {"cf-access-jwt-assertion": token}


def test_remote_access_requires_a_cloudflare_token(client: TestClient):
    denied = client.get("/api/tools", headers={"Cf-Access-Authenticated-User-Email": "person@schwalbe.example"})
    assert denied.status_code == 401
    assert "Counter" not in denied.text
    assert "postgresql://" not in denied.text

    allowed = client.get("/api/tools", headers=bearer(issue()))
    assert allowed.status_code == 200
    assert any(tool["id"] == "library" for tool in allowed.json())


def test_invalid_tokens_are_rejected(client: TestClient):
    now = int(time.time())
    cases = [
        issue(key=other_key),
        issue({"exp": now - 120}),
        issue({"aud": "another-audience"}),
        issue({"email": ""}),
        issue({"iss": "https://other.cloudflareaccess.com"}),
        "not-a-token",
    ]
    for token in cases:
        assert client.get("/api/tools", headers=bearer(token)).status_code == 401


def test_cookie_is_accepted_and_the_wrong_domain_is_forbidden(client: TestClient):
    cookie = client.get("/api/access/me", headers={"cookie": f"theme=light; CF_Authorization={issue()}"})
    assert cookie.status_code == 200
    assert cookie.json() == {"authenticated": True, "email": "person@schwalbe.example", "role": "employee"}

    outsider = client.get("/api/tools", headers=bearer(issue({"email": "person@outside.example"})))
    assert outsider.status_code == 403


def test_admin_routes_follow_the_token_role(client: TestClient):
    employee = client.get("/api/admin/status", headers=bearer(issue()))
    assert employee.status_code == 403
    admin = client.get("/api/admin/status", headers=bearer(issue({"email": "lead@schwalbe.example"})))
    assert admin.status_code == 200
    assert admin.json()["remoteAuth"] is True
    assert "token" not in admin.text


def test_local_health_token_does_not_open_the_api(client: TestClient):
    header = {"x-toolkit-local-token": "a" * 32}
    assert client.get("/api/health").status_code == 401
    assert client.get("/api/health", headers=header).status_code == 200
    assert client.get("/api/tools", headers=header).status_code == 401
    assert client.get("/docs").status_code == 404
    assert client.get("/openapi.json").status_code == 404


def test_remote_auth_off_keeps_the_local_workspace_open(client: TestClient, monkeypatch):
    monkeypatch.delenv("TOOLKIT_REMOTE_AUTH", raising=False)
    assert client.get("/api/workspace").status_code == 200
    assert client.get("/api/tools").status_code == 401
    assert client.get("/api/access/me").json() == {"authenticated": False}
    assert client.get("/api/admin/status").json()["remoteAuth"] is False


def test_missing_employee_domain_rejects_every_account(client: TestClient, monkeypatch):
    monkeypatch.setenv("TOOLKIT_ACCESS_EMPLOYEE_DOMAIN", "")
    assert client.get("/api/tools", headers=bearer(issue())).status_code == 403


def test_cert_lookup_stays_on_the_cloudflare_team_domain(client: TestClient, monkeypatch):
    monkeypatch.setenv("TOOLKIT_ACCESS_TEAM", "evil.example")
    seen = []
    set_cert_fetcher(lambda team: seen.append(team))
    assert client.get("/api/tools", headers=bearer(issue())).status_code == 401
    assert seen == []
