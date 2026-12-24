import json
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from api.access import clear_cert_cache, set_cert_fetcher
from api.admin import set_dump_runner, set_restore_runner
from api.admin_auth import clear_login_failures, hash_password, public_detail, verify_password
from api.backup import backup_is_due, verify_backup
from api.db import connection
from api.main import app
from tests.test_access import TEAM, bearer, certs, issue

PASSWORD = "correct-horse-1"
SECRET = "UniqueSecret99xx"
HOST = "c" * 32


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("TOOLKIT_BACKUP_DIR", str(tmp_path))
    monkeypatch.setenv("TOOLKIT_CONFIG_DIR", str(tmp_path))
    monkeypatch.setenv("TOOLKIT_DATABASE_MODE", "local")
    monkeypatch.delenv("TOOLKIT_REMOTE_AUTH", raising=False)
    monkeypatch.setenv("TOOLKIT_HOST_ADMIN_TOKEN", HOST)
    clear_login_failures()
    set_dump_runner(lambda path: path.write_bytes(b"PGDMP-admin-test"))
    restored: list[str] = []
    set_restore_runner(lambda path: restored.append(path.name))
    with TestClient(app) as test_client:
        with connection() as conn:
            conn.execute("delete from service_commands")
            conn.execute("delete from service_status")
            conn.execute("delete from admin_sessions")
            conn.execute("delete from employee_permissions")
            conn.execute("delete from employees")
            conn.execute("delete from audit_events")
        test_client.restored = restored
        yield test_client
    set_dump_runner(None)
    set_restore_runner(None)
    clear_login_failures()


def sign_in(client: TestClient, email="lead@schwalbe.example", password=PASSWORD):
    created = client.post(
        "/api/admin/bootstrap",
        json={"email": email, "displayName": "Lead", "password": password, "confirm": "CREATE ADMIN"},
        headers={"x-toolkit-host-admin": HOST},
    )
    assert created.status_code == 201
    assert password not in created.text
    assert "toolkit_admin_session=" not in created.text
    return created


def test_employee_sign_in_opens_the_toolkit_without_administration(client: TestClient):
    sign_in(client)
    created = client.post(
        "/api/admin/employees",
        json={
            "email": "floor@schwalbe.example",
            "displayName": "Floor",
            "role": "employee",
            "permissions": [],
            "password": "floor-pass-1",
            "confirm": "CREATE",
        },
    )
    assert created.status_code == 201
    client.post("/api/admin/logout")
    floor = client.post("/api/admin/login", json={"email": "floor@schwalbe.example", "password": "floor-pass-1"})
    assert floor.status_code == 200
    assert floor.json()["role"] == "employee"
    assert floor.json()["permissions"] == []
    assert client.get("/api/session").json()["role"] == "employee"
    assert client.get("/api/admin/employees").status_code == 403
    client.post("/api/admin/logout")


def test_password_hash_and_backup_policy(tmp_path):
    stored = hash_password(PASSWORD)
    assert verify_password(PASSWORD, stored)
    assert not verify_password("wrong-password", stored)
    assert "password" not in public_detail({"password": SECRET, "mode": "remote", "nested": {"token": "abc"}})
    assert public_detail({"mode": "remote"}) == {"mode": "remote"}
    now = datetime(2026, 12, 11, 2, 5)
    assert backup_is_due(now, 2, 0, None, True)
    assert not backup_is_due(now, 2, 0, now.date(), True)
    assert not backup_is_due(now, 3, 0, None, True)
    path = tmp_path / "20261211T020000Z-abcd.backup"
    path.write_bytes(b"not-a-dump")
    assert verify_backup(path, "0" * 64)


def test_bootstrap_login_and_hidden_session_token(client: TestClient):
    denied = client.get("/api/admin/employees")
    assert denied.status_code == 401
    unattended = client.post(
        "/api/admin/bootstrap",
        json={"email": "lead@schwalbe.example", "displayName": "Lead", "password": PASSWORD, "confirm": "CREATE ADMIN"},
    )
    assert unattended.status_code == 403
    created = sign_in(client)
    assert created.json()["role"] == "admin"
    assert "services.control" in created.json()["permissions"]
    again = client.post(
        "/api/admin/bootstrap",
        json={"email": "other@schwalbe.example", "displayName": "Other", "password": PASSWORD, "confirm": "CREATE ADMIN"},
        headers={"x-toolkit-host-admin": HOST},
    )
    assert again.status_code == 409
    missing = client.post("/api/admin/employees", json={"email": "a@schwalbe.example", "displayName": "A", "role": "employee", "confirm": "NOPE"})
    assert missing.status_code == 400
    created_employee = client.post(
        "/api/admin/employees",
        json={
            "email": "auditor@schwalbe.example",
            "displayName": "Auditor",
            "role": "employee",
            "permissions": ["audit.read"],
            "password": "auditor-pass-1",
            "confirm": "CREATE",
        },
    )
    assert created_employee.status_code == 201
    assert "password" not in created_employee.json()
    client.post("/api/admin/logout")
    auditor = client.post("/api/admin/login", json={"email": "auditor@schwalbe.example", "password": "auditor-pass-1"})
    assert auditor.status_code == 200
    assert client.get("/api/admin/audit").status_code == 200
    forbidden = client.get("/api/admin/employees")
    assert forbidden.status_code == 403
    assert "lead@schwalbe.example" not in forbidden.text


def test_destructive_actions_require_confirmation_and_verification(client: TestClient, tmp_path):
    sign_in(client)
    unconfirmed = client.post("/api/admin/backups", json={"confirm": "NO"})
    assert unconfirmed.status_code == 400
    created = client.post("/api/admin/backups", json={"confirm": "BACKUP"})
    assert created.status_code == 201
    backup_id = created.json()["id"]
    assert created.json()["verified"] is True
    assert (tmp_path / f"{backup_id}.backup").read_bytes().startswith(b"PGDMP")
    wrong = client.post(f"/api/admin/backups/{backup_id}/restore", json={"confirm": "RESTORE"})
    assert wrong.status_code == 400
    assert client.restored == []
    data = tmp_path / f"{backup_id}.backup"
    data.write_bytes(b"PGDMP-tampered")
    tampered = client.post(f"/api/admin/backups/{backup_id}/restore", json={"confirm": backup_id})
    assert tampered.status_code == 400
    assert "checksum" in tampered.text
    data.write_bytes(b"PGDMP-admin-test")
    restored = client.post(f"/api/admin/backups/{backup_id}/restore", json={"confirm": backup_id})
    assert restored.status_code == 200
    assert client.restored == [f"{backup_id}.backup"]
    schedule = client.put("/api/admin/backups/schedule", json={"enabled": True, "hour": 2, "minute": 15, "retentionCount": 4, "confirm": "SAVE"})
    assert schedule.status_code == 200
    assert schedule.json()["hour"] == 2


def test_database_changes_are_audited_without_secrets(client: TestClient, tmp_path, monkeypatch):
    def probe(url: str) -> str | None:
        if ":1/" in url:
            return "The database did not accept that connection."
        return None

    monkeypatch.setattr("api.admin.probe_database", probe)
    sign_in(client)
    failed = client.post(
        "/api/admin/database/test",
        json={"mode": "remote", "host": "127.0.0.1", "port": 1, "database": "schwalbe_toolkit", "user": "schwalbe", "password": SECRET, "sslMode": "disable"},
    )
    assert failed.status_code == 200
    assert failed.json()["ok"] is False
    assert SECRET not in failed.text
    saved = client.post(
        "/api/admin/database",
        json={
            "mode": "remote",
            "host": "127.0.0.1",
            "port": 5432,
            "database": "schwalbe_toolkit",
            "user": "schwalbe",
            "password": "remote-db-password-1",
            "sslMode": "disable",
            "confirm": "MIGRATE",
        },
    )
    assert saved.status_code == 200
    assert saved.json()["passwordConfigured"] is True
    assert "postgresql://" not in saved.text
    assert "password" not in saved.json()
    secret = (tmp_path / "database-pending.secret").read_text(encoding="utf-8")
    assert secret.startswith("postgresql://")
    assert "schwalbe" in secret
    audit = client.get("/api/admin/audit").json()
    blob = json.dumps(audit)
    assert "database.migrate" in blob
    assert "postgresql://" not in blob
    assert SECRET not in blob


def test_service_commands_and_the_last_administrator(client: TestClient):
    sign_in(client)
    stopped = client.post("/api/admin/services/postgres/stop", json={"confirm": "START"})
    assert stopped.status_code == 400
    queued = client.post("/api/admin/services/tunnel/restart", json={"confirm": "RESTART"})
    assert queued.status_code == 200
    assert queued.json()["status"] == "pending"
    claim = client.post("/api/admin/host/commands/claim")
    assert claim.status_code == 403
    me = client.get("/api/admin/employees").json()
    lead_id = me[0]["id"]
    own = client.post(f"/api/admin/employees/{lead_id}/revoke", json={"confirm": "REVOKE"})
    assert own.status_code == 409
    sessions = client.get("/api/admin/sessions").json()
    assert sessions
    revoked = client.post(f"/api/admin/sessions/{sessions[0]['id']}/revoke", json={"confirm": "REVOKE"})
    assert revoked.status_code == 200
    assert client.get("/api/admin/employees").status_code == 401


def test_revoked_cloudflare_account_and_health_token_cannot_administer(client: TestClient, monkeypatch):
    monkeypatch.setenv("TOOLKIT_REMOTE_AUTH", "1")
    monkeypatch.setenv("TOOLKIT_ACCESS_TEAM", TEAM)
    monkeypatch.setenv("TOOLKIT_ACCESS_AUD", "audience-tag-1")
    monkeypatch.setenv("TOOLKIT_ACCESS_ADMINS", "lead@schwalbe.example")
    monkeypatch.setenv("TOOLKIT_ACCESS_EMPLOYEE_DOMAIN", "schwalbe.example")
    monkeypatch.setenv("TOOLKIT_LOCAL_TOKEN", "b" * 32)
    monkeypatch.setenv("TOOLKIT_HOST_ADMIN_TOKEN", "c" * 32)
    clear_cert_cache()
    set_cert_fetcher(certs)
    with connection() as conn:
        conn.execute(
            """insert into employees (email, display_name, role, revoked_at)
               values ('person@schwalbe.example', 'Person', 'employee', now())"""
        )
    try:
        revoked = client.get("/api/tools", headers=bearer(issue()))
        assert revoked.status_code == 403
        assert "revoked" in revoked.text
        admin = client.get("/api/admin/status", headers=bearer(issue({"email": "lead@schwalbe.example"})))
        assert admin.status_code == 200
        health = {"x-toolkit-local-token": "b" * 32}
        assert client.get("/api/admin/employees", headers=health).status_code == 401
        assert client.get("/api/admin/bootstrap", headers={"x-toolkit-host-admin": "c" * 32}).json()["needsBootstrap"] is False
    finally:
        with connection() as conn:
            conn.execute("delete from admin_sessions")
            conn.execute("delete from employees")
        clear_cert_cache()
        set_cert_fetcher(None)


def test_desktop_administration_requires_local_key(client):
    local = TestClient(app, client=("127.0.0.1", 50001))
    headers = {"x-toolkit-host-admin": HOST, "x-toolkit-desktop": "1"}
    url = "/api/admin/me"
    assert local.get(url).status_code == 401
    assert local.get(url, headers=headers).json()["role"] == "admin"
    assert local.get("/api/admin/employees", headers=headers).status_code == 200
    assert local.get(url, headers={**headers, "origin": "http://localhost"}).status_code == 401
    assert client.get(url, headers=headers).status_code == 401
    assert local.get("/api/session", headers=headers).status_code == 401


def test_inventory_uses_browser_session(client, monkeypatch, tmp_path):
    import httpx
    from api import main
    key = tmp_path / "web.key"
    key.write_text("w" * 64)
    monkeypatch.setattr(main, "INVENTORY_KEY", key)

    async def forward(self, method, url, **kwargs):
        assert url == "http://127.0.0.1:8080/api/auth/me"
        headers = kwargs["headers"]
        assert headers["x-inventory-name"] == "lead%40schwalbe.example"
        assert headers["x-inventory-role"] == "admin"
        return httpx.Response(200, json={"role": "admin"})

    monkeypatch.setattr(httpx.AsyncClient, "request", forward)
    url = "/api/inventory/api/auth/me"
    assert client.get(url).status_code == 401
    local = TestClient(app, client=("127.0.0.1", 50001))
    credentials = {"email": "lead@schwalbe.example", "password": PASSWORD}
    created = local.post("/api/admin/employees",
                         headers={"x-toolkit-host-admin": HOST, "x-toolkit-desktop": "1"},
                         json={**credentials, "role": "admin", "displayName": "Lead",
                               "permissions": [], "confirm": "CREATE"})
    assert created.status_code == 201
    assert client.post("/api/admin/login", json=credentials).status_code == 200
    assert client.get(url, headers={"x-inventory-role": "employee"}).status_code == 200
    assert client.post("/api/inventory/api/users").status_code == 404
    with connection() as conn:
        conn.execute("update employees set revoked_at = now()")
    assert client.get(url).status_code == 401
