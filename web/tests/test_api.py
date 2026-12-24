import pytest
from fastapi.testclient import TestClient

from api.admin_auth import hash_password
from api.db import connection
from api.main import app

ADMIN_EMAIL = "catalog-admin@schwalbe.example"
EMPLOYEE_EMAIL = "catalog-employee@schwalbe.example"
ACCOUNT_PASSWORD = "catalog-pass-1"


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture(autouse=True)
def clear_announcements(client):
    with connection() as conn:
        conn.execute("delete from announcements")
    yield
    with connection() as conn:
        conn.execute("delete from announcements")


def account(email: str, role: str) -> None:
    with connection() as conn:
        conn.execute("delete from admin_sessions where email = %s", (email,))
        conn.execute("delete from employees where email = %s", (email,))
        conn.execute(
            "insert into employees (email, display_name, role, password_hash) values (%s, %s, %s, %s)",
            (email, role.title(), role, hash_password(ACCOUNT_PASSWORD)),
        )


def sign_in(client: TestClient, email: str) -> None:
    signed_in = client.post("/api/admin/login", json={"email": email, "password": ACCOUNT_PASSWORD})
    assert signed_in.status_code == 200
    assert signed_in.json()["email"] == email


def test_workspace_catalog_comes_from_postgresql(client: TestClient):
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json() == {"ok": True, "engine": "postgresql", "connection": "server"}

    workspace = client.get("/api/workspace").json()
    assert workspace["heading"] == "A place for every tool."
    assert workspace["bannerHeading"] == "Good work starts\nwith the right tools."
    assert workspace["appVersion"] == "1.7.9"

    assert client.get("/api/overview").status_code == 401
    assert client.get("/api/admin/overview").status_code == 403
    locked = client.get("/api/tools")
    assert locked.status_code == 401
    account(ADMIN_EMAIL, "admin")
    account(EMPLOYEE_EMAIL, "employee")
    sign_in(client, EMPLOYEE_EMAIL)
    overview = client.get("/api/overview").json()
    assert overview["database"]["capacity"] >= overview["database"]["used"] >= 0
    assert overview["database"]["waiting"] >= 0
    assert isinstance(overview["database"]["primary"], bool)
    employee_tools = client.get("/api/tools")
    assert employee_tools.status_code == 200
    employee_ids = [tool["id"] for tool in employee_tools.json()]
    assert employee_ids == ["library", "connect-pwa", "inventory"]
    assert "freight-pictures" not in employee_ids
    assert "chatbot" not in employee_ids
    assert "palletvision-collector" not in employee_ids
    assert client.get("/api/tools/connect-pwa").status_code == 200
    assert client.get("/api/tools/freight-pictures").status_code == 404
    assert client.get("/api/session").json()["role"] == "employee"

    sign_in(client, ADMIN_EMAIL)
    tools_response = client.get("/api/tools")
    assert tools_response.status_code == 200
    tools = tools_response.json()
    assert [tool["id"] for tool in tools] == [
        "library",
        "connect-pwa",
        "inventory",
    ]
    assert sum(tool["available"] for tool in tools) == 3

    inventory = client.get("/api/tools/inventory")
    assert inventory.status_code == 200
    assert inventory.json()["name"] == "Inventory Management"
    assert client.get("/api/tools/counter").status_code == 404
    assert client.get("/api/tools/not-a-tool").status_code == 404
    assert client.get("/api/tools/counter%27%20or%201%3D1").status_code == 404

    library = client.get("/api/tools", params={"q": "library"}).json()
    assert any(tool["name"] == "Library" for tool in library)
    assert all(tool["name"] != "Counter" for tool in library)
    assert client.get("/api/tools", params={"q": "%"}).json() == []
    assert client.get("/api/tools", params={"q": "a" * 81}).status_code == 400


def test_connect_pwa_requires_sign_in_and_reports_desktop_status(client: TestClient, monkeypatch):
    client.cookies.clear()
    locked = client.get("/api/connect-pwa")
    assert locked.status_code == 401

    account(ADMIN_EMAIL, "admin")
    sign_in(client, ADMIN_EMAIL)

    from api import connect_pwa
    from api import main as api_main

    monkeypatch.setattr(api_main, "fetch_hub", lambda action="status", data=None: {
        **connect_pwa.UNAVAILABLE,
        "desktopAvailable": True,
        "running": True,
        "port": 48734,
        "error": "",
        "qrUrl": "https://192.168.1.20:48734/install",
        "addresses": ["https://192.168.1.20:48734"],
        "reachability": {"freight": True, "palletvision": False},
    })
    live = client.get("/api/connect-pwa")
    assert live.status_code == 200
    payload = live.json()
    assert payload["desktopAvailable"] is True
    assert payload["running"] is True
    assert payload["port"] == 48734
    assert payload["qrUrl"].endswith("/install")
    assert payload["reachability"]["freight"] is True

    blocked = client.post(
        "/api/connect-pwa",
        headers={"origin": "https://evil.example"},
        json={"action": "retryPhoneCertificate"},
    )
    assert blocked.status_code == 403

    unknown = client.post(
        "/api/connect-pwa",
        headers={"sec-fetch-site": "same-origin"},
        json={"action": "explode"},
    )
    assert unknown.status_code == 400

    retried = client.post(
        "/api/connect-pwa",
        headers={"sec-fetch-site": "same-origin"},
        json={"action": "retryPhoneCertificate"},
    )
    assert retried.status_code == 200
    assert retried.json()["port"] == 48734


def test_demo_notifications_are_stored_and_dismissed(client: TestClient):
    blocked = client.post(
        "/api/announcements",
        headers={"origin": "https://evil.example"},
        json={"kind": "demo"},
    )
    assert blocked.status_code == 403

    created = client.post(
        "/api/announcements",
        headers={"sec-fetch-site": "same-origin"},
        json={"kind": "demo", "title": "<script>alert(1)</script>"},
    )
    assert created.status_code == 201
    announcement = created.json()
    assert announcement["title"] == "1 picker needs water"
    assert "picker schedules have not changed" in announcement["detail"]

    again = client.post(
        "/api/announcements",
        headers={"sec-fetch-site": "none"},
        json={"kind": "demo"},
    )
    assert again.status_code == 200
    assert again.json()["id"] == announcement["id"]

    listed = client.get("/api/announcements").json()
    assert [item["id"] for item in listed] == [announcement["id"]]

    dismissed = client.post(
        f"/api/announcements/{announcement['id']}/dismiss",
        headers={"sec-fetch-site": "same-origin"},
    )
    assert dismissed.status_code == 204
    assert client.get("/api/announcements").json() == []
    missing = client.post(
        f"/api/announcements/{announcement['id']}/dismiss",
        headers={"sec-fetch-site": "same-origin"},
    )
    assert missing.status_code == 404
