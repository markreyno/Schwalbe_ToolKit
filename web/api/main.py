import hmac
from pathlib import Path
from urllib.parse import quote

import httpx
from fastapi.responses import Response
import os
import re
import threading
from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from psycopg.errors import UniqueViolation
from starlette.exceptions import HTTPException as StarletteHTTPException

from api.access import access_decision, remote_auth_enabled, host_admin_token_ok
from api.admin import router as admin_router
from api.admin import start_backup_scheduler
from api.admin_auth import current_actor
from api.connect_pwa import HubRequestError, fetch_hub, fetch_overview
from api.db import close_pool, connection, open_pool

TOOL_ID = re.compile(r"^[a-z0-9-]{1,64}$")
ANNOUNCEMENT_ID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)
DIST = os.path.join(os.path.dirname(__file__), "..", "dist")
DIST = os.path.abspath(DIST)
MAX_BODY = 1024
INVENTORY_LIMIT = 11 * 1024 * 1024
INVENTORY_KEY = Path.home() / ".schwalbe-toolkit" / "inventory-web.key"
ADMIN_BODY = 16384
CONNECT_PWA_ACTIONS = {
    "status",
    "setTailscale",
    "setManualAddress",
    "setPhoneUseHttps",
    "setAllowInsecureHttp",
    "retryPhoneCertificate",
}
_backup_stop = threading.Event()
CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
DEMO = {
    "kind": "demo",
    "tag": "DEMO NOTIFICATION",
    "title": "1 picker needs water",
    "subject": "Demo Picker · Watering overdue",
    "detail": "This is a test announcement. Your picker schedules have not changed.",
}

production = os.environ.get("TOOLKIT_WEB_ENV") == "production"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    open_pool()
    start_backup_scheduler(_backup_stop)
    yield
    _backup_stop.set()
    close_pool()


app = FastAPI(
    title="Schwalbe ToolKit",
    docs_url=None if production else "/docs",
    redoc_url=None,
    openapi_url=None if production else "/openapi.json",
    lifespan=lifespan,
)


@app.exception_handler(StarletteHTTPException)
async def http_error(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
    message = exc.detail if isinstance(exc.detail, str) else "The workspace could not complete that request."
    return JSONResponse({"error": message}, status_code=exc.status_code)


@app.exception_handler(Exception)
async def unexpected_error(_request: Request, _exc: Exception) -> JSONResponse:
    print("Request failed")
    return JSONResponse({"error": "The workspace could not complete that request."}, status_code=500)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    if request.method == "POST" and request.url.path.startswith("/api/"):
        length = request.headers.get("content-length")
        limit = ADMIN_BODY if request.url.path.startswith("/api/admin") else MAX_BODY
        if request.url.path.startswith("/api/inventory/"):
            limit = INVENTORY_LIMIT
        if length is not None and length.isdigit() and int(length) > limit:
            return JSONResponse({"error": "Request body is too large."}, status_code=413)
    denied = access_decision(request)
    if denied is not None:
        denied.headers["x-content-type-options"] = "nosniff"
        denied.headers["cache-control"] = "no-store"
        return denied
    response = await call_next(request)
    response.headers["x-content-type-options"] = "nosniff"
    response.headers["referrer-policy"] = "same-origin"
    if request.url.path.startswith("/api/"):
        response.headers["cache-control"] = "no-store"
    elif production:
        response.headers["content-security-policy"] = CSP
    return response


def allows_write(request: Request) -> bool:
    site = request.headers.get("sec-fetch-site")
    if site is not None:
        return site in {"same-origin", "none"}
    origin = request.headers.get("origin")
    if origin is None or origin == "null":
        return False
    try:
        return origin_host(origin) == request.headers.get("host")
    except ValueError:
        return False


def origin_host(origin: str) -> str:
    from urllib.parse import urlparse

    parsed = urlparse(origin)
    if not parsed.scheme or not parsed.netloc:
        raise ValueError(origin)
    return parsed.netloc


def like_pattern(query: str) -> str:
    escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def tool_json(row: dict) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "description": row["description"],
        "icon": row["icon"],
        "category": row["category"],
        "available": bool(row["available"]),
        "sortOrder": row["sort_order"],
        "audience": row["audience"],
    }


def workspace_json(row: dict) -> dict:
    return {
        "eyebrow": row["eyebrow"],
        "heading": row["heading"],
        "subtitle": row["subtitle"],
        "bannerTag": row["banner_tag"],
        "bannerHeading": row["banner_heading"],
        "bannerBody": row["banner_body"],
        "noteTitle": row["note_title"],
        "noteBody": row["note_body"],
        "appVersion": row["app_version"],
    }


def announcement_json(row: dict) -> dict:
    return {
        "id": row["id"],
        "kind": row["kind"],
        "tag": row["tag"],
        "title": row["title"],
        "subject": row["subject"],
        "detail": row["detail"],
    }


@app.get("/api/health")
def health() -> dict:
    with connection() as conn:
        conn.execute("select 1")
    return {"ok": True, "engine": "postgresql", "connection": "server"}


def database_overview():
    pool = open_pool()
    try:
        with pool.connection(timeout=2) as conn:
            row = conn.execute("""
                select not pg_is_in_recovery() as primary_node,
                       (select count(*) from pg_stat_activity where datname = current_database()
                        and state = 'active' and wait_event_type = 'Lock') as waiting,
                       event.created_at as backup, event.action as backup_action
                from (values (1)) as health(id)
                left join lateral (
                    select created_at, action from audit_events
                    where action in ('backup.create', 'backup.failed')
                    order by created_at desc, id desc limit 1
                ) as event on true
            """).fetchone()
    except Exception:
        return None
    stats = pool.get_stats()
    return {
        "primary": row["primary_node"],
        "backupFailed": row["backup_action"] == "backup.failed",
        "backup": row["backup"].isoformat() if row["backup"] else None,
        "waiting": row["waiting"],
        "used": stats["pool_size"] - stats["pool_available"],
        "capacity": stats["pool_max"],
    }


@app.get("/api/admin/overview")
def desktop_overview(request: Request):
    key = os.environ.get("TOOLKIT_OVERVIEW_KEY", "")
    dev = (os.environ.get("TOOLKIT_WEB_ENV") == "development" and len(key) >= 32
           and request.client is not None and request.client.host == "127.0.0.1"
           and hmac.compare_digest(key.encode(), request.headers.get("x-overview-key", "").encode()))
    if not dev and not host_admin_token_ok(request):
        raise HTTPException(403, "Desktop access required.")
    return database_overview()


@app.get("/api/overview")
def overview(request: Request):
    signed_in(request)
    return {"database": database_overview(), "host": fetch_overview()}


@app.get("/api/workspace")
def workspace() -> dict:
    with connection() as conn:
        row = conn.execute(
            """select eyebrow, heading, subtitle, banner_tag, banner_heading, banner_body,
                      note_title, note_body, app_version
               from workspace where id = 1"""
        ).fetchone()
    if row is None:
        raise HTTPException(404, "Workspace was not found.")
    return workspace_json(row)


def signed_in(request: Request):
    actor = current_actor(request)
    if actor is None:
        raise HTTPException(401, "Sign in to open the toolkit.")
    return actor


@app.get("/api/session")
def session(request: Request) -> dict:
    return signed_in(request).public()


@app.get("/api/tools")
def tools(request: Request, q: str = "") -> list[dict]:
    actor = signed_in(request)
    query = q.strip()
    if len(query) > 80:
        raise HTTPException(400, "Search text is too long.")
    pattern = "" if query == "" else like_pattern(query.lower())
    with connection() as conn:
        rows = conn.execute(
            """select id, name, description, icon, category, available, sort_order, audience
               from tools
               where web_visible = true
                 and (audience = 'employee' or %s = 'admin')
                 and (%s = '' or lower(name || ' ' || description || ' ' || category) like %s escape '\\')
               order by sort_order""",
            (actor.role, query, pattern),
        ).fetchall()
    return [tool_json(row) for row in rows]


@app.get("/api/tools/{tool_id}")
def tool(tool_id: str, request: Request) -> dict:
    actor = signed_in(request)
    if not TOOL_ID.match(tool_id):
        raise HTTPException(404, "Tool was not found.")
    with connection() as conn:
        row = conn.execute(
            """select id, name, description, icon, category, available, sort_order, audience
               from tools
               where id = %s
                 and web_visible = true
                 and (audience = 'employee' or %s = 'admin')""",
            (tool_id, actor.role),
        ).fetchone()
    if row is None:
        raise HTTPException(404, "Tool was not found.")
    return tool_json(row)


@app.get("/api/connect-pwa")
def connect_pwa_status(request: Request) -> dict:
    signed_in(request)
    try:
        return fetch_hub()
    except HubRequestError as exc:
        raise HTTPException(exc.status, exc.message) from None


@app.post("/api/connect-pwa")
async def connect_pwa_action(request: Request) -> dict:
    signed_in(request)
    if not allows_write(request):
        raise HTTPException(403, "This action is only available from the workspace.")
    if request.headers.get("content-length") in {None, "0"}:
        body: object = {}
    else:
        try:
            body = await request.json()
        except Exception:
            raise HTTPException(400, "Request body must be JSON.") from None
    if not isinstance(body, dict):
        raise HTTPException(400, "Request body must be JSON.")
    action = body.get("action", "status")
    data = body.get("data")
    if action not in CONNECT_PWA_ACTIONS:
        raise HTTPException(400, "Unsupported Connect PWA action.")
    if data is None:
        data = {}
    if not isinstance(data, dict):
        raise HTTPException(400, "Connect PWA action data must be an object.")
    try:
        return fetch_hub(str(action), data)
    except HubRequestError as exc:
        raise HTTPException(exc.status, exc.message) from None


@app.get("/api/announcements")
def announcements() -> list[dict]:
    with connection() as conn:
        rows = conn.execute(
            """select id, kind, tag, title, subject, detail
               from announcements
               where dismissed_at is null
               order by created_at desc"""
        ).fetchall()
    return [announcement_json(row) for row in rows]


@app.post("/api/announcements")
async def create_announcement(request: Request):
    if not allows_write(request):
        raise HTTPException(403, "This action is only available from the workspace.")
    if request.headers.get("content-length") in {None, "0"}:
        body: object = {}
    else:
        try:
            body = await request.json()
        except Exception:
            raise HTTPException(400, "Request body must be JSON.") from None
    if not isinstance(body, dict) or body.get("kind") != "demo":
        raise HTTPException(400, "Only the demo notification can be created.")
    status, row = save_demo_announcement()
    return JSONResponse(announcement_json(row), status_code=status)


def save_demo_announcement() -> tuple[int, dict]:
    with connection() as conn:
        existing = conn.execute(
            """select id, kind, tag, title, subject, detail
               from announcements
               where kind = %s and dismissed_at is null
               limit 1""",
            (DEMO["kind"],),
        ).fetchone()
        if existing is not None:
            return 200, existing
    try:
        with connection() as conn:
            inserted = conn.execute(
                """insert into announcements (id, kind, tag, title, subject, detail)
                   values (%s, %s, %s, %s, %s, %s)
                   returning id, kind, tag, title, subject, detail""",
                (str(uuid4()), DEMO["kind"], DEMO["tag"], DEMO["title"], DEMO["subject"], DEMO["detail"]),
            ).fetchone()
    except UniqueViolation:
        with connection() as conn:
            raced = conn.execute(
                """select id, kind, tag, title, subject, detail
                   from announcements
                   where kind = %s and dismissed_at is null
                   limit 1""",
                (DEMO["kind"],),
            ).fetchone()
        if raced is None:
            raise
        return 200, raced
    if inserted is None:
        raise HTTPException(500, "The workspace could not complete that request.")
    return 201, inserted


@app.post("/api/announcements/{announcement_id}/dismiss", status_code=204)
def dismiss_announcement(announcement_id: str, request: Request) -> None:
    if not allows_write(request):
        raise HTTPException(403, "This action is only available from the workspace.")
    if not ANNOUNCEMENT_ID.match(announcement_id):
        raise HTTPException(404, "Notification was not found.")
    with connection() as conn:
        row = conn.execute(
            """update announcements set dismissed_at = now()
               where id = %s and dismissed_at is null
               returning id""",
            (announcement_id,),
        ).fetchone()
    if row is None:
        raise HTTPException(404, "Notification was not found.")


@app.get("/api/access/me")
def access_me(request: Request) -> dict:
    identity = getattr(request.state, "identity", None)
    if identity is None:
        return {"authenticated": False}
    return {"authenticated": True, "email": identity.email, "role": identity.role}


@app.get("/api/admin/status")
def admin_status(request: Request) -> dict:
    if remote_auth_enabled():
        identity = getattr(request.state, "identity", None)
        if identity is None or identity.role != "admin":
            raise HTTPException(403, "This action requires an administrator.")
    return {"ok": True, "remoteAuth": remote_auth_enabled()}


@app.api_route("/api/inventory/api/{path:path}", methods=["GET", "POST", "PATCH", "DELETE", "PUT"])
async def inventory(request: Request, path: str):
    actor = signed_in(request)
    if not re.fullmatch(r"auth/me|locations/scan|(?:audit|products|count-lists)(?:/[a-zA-Z0-9_-]+)*", path):
        raise HTTPException(404, "Unknown inventory endpoint.")
    if request.method != "GET" and not allows_write(request):
        raise HTTPException(403, "Same-origin requests only.")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > INVENTORY_LIMIT:
            raise HTTPException(413, "Request body is too large.")
        body.extend(chunk)
    try:
        key = INVENTORY_KEY.read_text(encoding="ascii").strip()
        if len(key) != 64:
            raise OSError
        headers = {
            "x-inventory-key": key,
            "x-inventory-subject": f"employee:{actor.employee_id}" if actor.employee_id else "email:" + quote(actor.email.lower()),
            "x-inventory-name": quote(actor.email),
            "x-inventory-role": actor.role,
            "content-type": request.headers.get("content-type", "application/json"),
        }
        async with httpx.AsyncClient(trust_env=False, timeout=60) as client:
            result = await client.request(request.method, f"http://127.0.0.1:8080/api/{path}",
                                          headers=headers, params=request.query_params.multi_items(), content=bytes(body))
    except (OSError, httpx.HTTPError):
        raise HTTPException(503, "The inventory service is unavailable.")
    headers = {k: result.headers[k] for k in ("content-type", "content-disposition") if k in result.headers}
    return Response(result.content, status_code=result.status_code, headers=headers)


app.include_router(admin_router)


@app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
def missing_api(path: str) -> None:
    raise HTTPException(404, "Not found.")


def static_file(request_path: str) -> str | None:
    if not os.path.isdir(DIST):
        return None
    relative = "index.html" if request_path in {"", "/"} else request_path.lstrip("/")
    candidate = os.path.realpath(os.path.join(DIST, relative))
    root = os.path.realpath(DIST)
    if candidate != root and not candidate.startswith(root + os.sep):
        return None
    if os.path.isfile(candidate):
        return candidate
    if os.path.splitext(request_path)[1]:
        return None
    index = os.path.join(root, "index.html")
    return index if os.path.isfile(index) else None


@app.get("/{full_path:path}")
def frontend(full_path: str) -> FileResponse:
    file = static_file(full_path)
    if file is None:
        raise HTTPException(404, "Not found.")
    return FileResponse(file)
