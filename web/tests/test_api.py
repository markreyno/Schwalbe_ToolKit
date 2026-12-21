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

    locked = client.get("/api/tools")
    assert locked.status_code == 401
    account(ADMIN_EMAIL, "admin")
    account(EMPLOYEE_EMAIL, "employee")
    sign_in(client, EMPLOYEE_EMAIL)
    employee_tools = client.get("/api/tools")
    assert employee_tools.status_code == 200
    employee_ids = [tool["id"] for tool in employee_tools.json()]
    assert "freight-pictures" in employee_ids
    assert "inventory" in employee_ids
    assert "chatbot" in employee_ids
    assert "connect-pwa" not in employee_ids
    assert "palletvision-collector" not in employee_ids
    assert client.get("/api/tools/connect-pwa").status_code == 404
    assert client.get("/api/session").json()["role"] == "employee"

    sign_in(client, ADMIN_EMAIL)
    tools_response = client.get("/api/tools")
    assert tools_response.status_code == 200
    tools = tools_response.json()
    assert [tool["id"] for tool in tools] == [
        "library",
        "connect-pwa",
        "freight-pictures",
        "palletvision-collector",
        "uline-raffle",
        "counter",
        "pallet-label-printer",
        "picker-water",
        "inventory",
        "chatbot",
    ]
    assert sum(tool["available"] for tool in tools) == 10

    counter = client.get("/api/tools/counter")
    assert counter.status_code == 200
    assert counter.json()["name"] == "Counter"
    assert client.get("/api/tools/not-a-tool").status_code == 404
    assert client.get("/api/tools/counter%27%20or%201%3D1").status_code == 404

    pallet = client.get("/api/tools", params={"q": "pallet"}).json()
    assert any(tool["name"] == "Pallet Label Printer" for tool in pallet)
    assert all(tool["name"] != "Counter" for tool in pallet)
    assert client.get("/api/tools", params={"q": "%"}).json() == []
    assert client.get("/api/tools", params={"q": "a" * 81}).status_code == 400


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
