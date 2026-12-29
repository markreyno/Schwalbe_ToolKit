import json
import os
import re
import shutil
import subprocess
import threading
from datetime import datetime
from pathlib import Path
from urllib.parse import quote, urlparse

import psycopg
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse

from api.access import host_admin_token_ok
from api.admin_auth import (
    PERMISSIONS,
    ACTIONS,
    active_admin_count,
    current_actor,
    employee_rows,
    hash_password,
    json_body,
    login_allowed,
    login_failed,
    normalize_email,
    normalize_name,
    normalize_password,
    normalize_permissions,
    open_password_session,
    public_detail,
    require_confirm,
    require_permission,
    service_action,
    valid_backup_id,
    verify_password,
    write_audit,
)
from api.backup import backup_is_due, checksum_file, new_backup_id, resolve_backup, retention_keep, verify_backup
from api.db import connection, database_url

router = APIRouter(prefix="/api/admin")
HOST = "This action is only available on the host computer."
ADMIN = "This action requires an administrator."
SSL_MODES = {"disable", "require", "verify-ca", "verify-full"}
_dump_runner = None
_restore_runner = None
_scheduler_started = False


def set_dump_runner(runner) -> None:
    global _dump_runner
    _dump_runner = runner


def set_restore_runner(runner) -> None:
    global _restore_runner
    _restore_runner = runner


def redact_text(text: str) -> str:
    text = re.sub(r"postgres(?:ql)?://\S+", "postgresql://[redacted]", text, flags=re.IGNORECASE)
    text = re.sub(r"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}", "[redacted-jwt]", text)
    return text


def require_host(request: Request) -> None:
    if not host_admin_token_ok(request):
        raise HTTPException(403, HOST)


def config_dir() -> Path | None:
    raw = os.environ.get("TOOLKIT_CONFIG_DIR", "").strip()
    if not raw:
        return None
    path = Path(raw)
    path.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(path, 0o700)
    except OSError:
        pass
    return path


def backup_directory() -> Path:
    raw = os.environ.get("TOOLKIT_BACKUP_DIR", "").strip()
    if not raw:
        raise HTTPException(400, "Backups are stored on the host computer.")
    path = Path(raw)
    path.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(path, 0o700)
    except OSError:
        pass
    return path


def split_database_url(url: str) -> tuple[str, str]:
    parsed = urlparse(url)
    password = parsed.password or ""
    host = parsed.hostname or ""
    username = parsed.username or ""
    netloc = f"{username}@{host}" if username else host
    if parsed.port:
        netloc += f":{parsed.port}"
    clean = parsed._replace(netloc=netloc, fragment="").geturl()
    return password, clean


def build_database_url(mode: str, host: str, port: int, database: str, user: str, password: str, ssl_mode: str) -> str:
    if mode == "local":
        if not re.fullmatch(r"[A-Za-z0-9]{24,128}", password):
            raise HTTPException(400, "The local database password is not configured on this computer.")
        return f"postgresql://schwalbe:{quote(password)}@127.0.0.1:5432/schwalbe_toolkit"
    if not re.fullmatch(r"[A-Za-z0-9.-]{1,253}", host) or host.startswith(".") or ".." in host:
        raise HTTPException(400, "Enter the database server address.")
    if port < 1 or port > 65535:
        raise HTTPException(400, "Enter the database port.")
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,63}", database) or not re.fullmatch(r"[A-Za-z0-9._-]{1,63}", user):
        raise HTTPException(400, "Enter the database name and user.")
    if ssl_mode not in SSL_MODES:
        raise HTTPException(400, "Choose a TLS mode for the database connection.")
    if not password:
        raise HTTPException(400, "Enter the database password. It is stored on the host computer and is not shown again.")
    return f"postgresql://{quote(user)}:{quote(password)}@{host}:{port}/{quote(database)}?sslmode={ssl_mode}"


def describe_database(url: str, mode: str) -> dict:
    if mode != "remote":
        return {
            "mode": "local",
            "host": "127.0.0.1",
            "port": 5432,
            "name": "schwalbe_toolkit",
            "user": "schwalbe",
            "sslMode": "disable",
            "passwordConfigured": True,
        }
    parsed = urlparse(url)
    return {
        "mode": "remote",
        "host": parsed.hostname or "",
        "port": parsed.port or 5432,
        "name": parsed.path.lstrip("/"),
        "user": parsed.username or "",
        "sslMode": "require" if "sslmode=" not in (parsed.query or "") else parsed.query.split("sslmode=")[1].split("&")[0],
        "passwordConfigured": bool(parsed.password),
    }


def probe_database(url: str) -> str | None:
    try:
        with psycopg.connect(url, connect_timeout=5) as conn:
            conn.execute("select 1")
    except Exception:
        return "The database did not accept that connection."
    return None


def write_private(path: Path, content: str) -> None:
    handle = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(handle, "w", encoding="utf-8") as file:
        file.write(content)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def wsl_database_command(tool: str) -> list[str] | None:
    config = os.environ.get("TOOLKIT_CONFIG_DIR")
    if (os.name != "nt" or not config or os.environ.get("TOOLKIT_DATABASE_MODE") != "local"
            or not database_url().endswith("@127.0.0.1:5432/schwalbe_toolkit")
            or not (Path(config) / "wsl-engine").is_file()):
        return None
    return ["wsl.exe", "-d", "Schwalbe-ToolKit", "-u", "root", "--cd", "/", "--exec",
            "docker", "exec", "-i", "schwalbe-toolkit-postgres-1", tool, "-U", "schwalbe"]


def default_dump(path: Path) -> None:
    url = database_url()
    password, clean = split_database_url(url)
    env = os.environ.copy()
    if password:
        env["PGPASSWORD"] = password
    command = wsl_database_command("pg_dump")
    if command:
        with path.open("wb") as output:
            result = subprocess.run(command + ["-Fc", "schwalbe_toolkit"], stdout=output, check=False)
        if result.returncode != 0 or not path.stat().st_size:
            raise HTTPException(500, "The WSL database backup failed.")
        return
    if shutil.which("pg_dump"):
        result = subprocess.run(
            ["pg_dump", "--format=custom", "--file", str(path), "--dbname", clean, "--no-password"],
            env=env,
            capture_output=True,
            check=False,
        )
        if result.returncode != 0:
            raise HTTPException(500, "The backup could not be created.")
        return
    if os.environ.get("TOOLKIT_DATABASE_MODE", "local") != "local":
        raise HTTPException(400, "Install pg_dump on this computer before backing up a remote database.")
    compose = Path(__file__).resolve().parent.parent / "docker-compose.yml"
    result = subprocess.run(
        ["docker", "compose", "-f", str(compose), "exec", "-T", "postgres", "pg_dump", "-U", "schwalbe", "-Fc", "schwalbe_toolkit"],
        capture_output=True,
        check=False,
    )
    if result.returncode != 0 or not result.stdout.startswith(b"PGDMP"):
        raise HTTPException(500, "The backup could not be created.")
    path.write_bytes(result.stdout)


def default_restore(path: Path) -> None:
    url = database_url()
    password, clean = split_database_url(url)
    env = os.environ.copy()
    if password:
        env["PGPASSWORD"] = password
    command = wsl_database_command("pg_restore")
    if command:
        with path.open("rb") as source:
            result = subprocess.run(command + ["--clean", "--if-exists", "--no-owner", "-d", "schwalbe_toolkit"],
                                    stdin=source, check=False)
        if result.returncode != 0:
            raise HTTPException(500, "The WSL database restore failed.")
        return
    if shutil.which("pg_restore"):
        result = subprocess.run(
            ["pg_restore", "--clean", "--if-exists", "--no-owner", "--dbname", clean, "--no-password", str(path)],
            env=env,
            capture_output=True,
            check=False,
        )
        if result.returncode != 0:
            raise HTTPException(500, "The backup could not be restored.")
        return
    raise HTTPException(400, "Install pg_restore on this computer before restoring a backup.")


def create_backup(actor_email: str) -> dict:
    try:
        return _create_backup(actor_email)
    except Exception:
        try:
            write_audit(actor_email, "backup.failed", "database", {})
        except Exception:
            print("Unable to record backup failure")
        raise


def _create_backup(actor_email: str) -> dict:
    directory = backup_directory()
    backup_id = new_backup_id(datetime.now().astimezone())
    path = directory / f"{backup_id}.backup"
    (_dump_runner or default_dump)(path)
    digest = checksum_file(path)
    problem = verify_backup(path, digest)
    if problem:
        path.unlink(missing_ok=True)
        raise HTTPException(500, "The backup could not be verified and was discarded.")
    record = {
        "id": backup_id,
        "createdAt": datetime.now().astimezone().isoformat(),
        "bytes": path.stat().st_size,
        "sha256": digest,
        "verified": True,
    }
    write_private(directory / f"{backup_id}.json", json.dumps(record))
    ids = sorted(item.stem for item in directory.glob("*.backup") if resolve_backup(directory, item.stem))
    with connection() as conn:
        schedule = conn.execute("select retention_count from backup_schedule where id = 1").fetchone()
    for old in retention_keep(ids, int(schedule["retention_count"])):
        (directory / f"{old}.backup").unlink(missing_ok=True)
        (directory / f"{old}.json").unlink(missing_ok=True)
    write_audit(actor_email, "backup.create", backup_id, {"bytes": record["bytes"]})
    return record


def list_backups() -> list[dict]:
    try:
        directory = backup_directory()
    except HTTPException:
        return []
    records = []
    for meta_path in sorted(directory.glob("*.json"), reverse=True):
        backup_id = meta_path.stem
        data_path = resolve_backup(directory, backup_id)
        if data_path is None:
            continue
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        verified = verify_backup(data_path, str(meta.get("sha256", ""))) is None
        records.append({
            "id": backup_id,
            "createdAt": meta.get("createdAt", ""),
            "bytes": data_path.stat().st_size if data_path.is_file() else 0,
            "sha256": meta.get("sha256", "") if verified else "",
            "verified": verified,
        })
    return records


def restore_backup(actor_email: str, backup_id: str) -> None:
    directory = backup_directory()
    path = resolve_backup(directory, backup_id)
    meta_path = directory / f"{backup_id}.json"
    if path is None or not meta_path.is_file():
        raise HTTPException(404, "Backup was not found.")
    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise HTTPException(400, "The backup metadata could not be read.") from exc
    problem = verify_backup(path, str(meta.get("sha256", "")))
    if problem:
        raise HTTPException(400, problem)
    (_restore_runner or default_restore)(path)
    write_audit(actor_email, "backup.restore", backup_id, {})


def run_scheduled_backup() -> None:
    now = datetime.now().astimezone()
    with connection() as conn:
        schedule = conn.execute(
            "select enabled, hour, minute, last_run_on from backup_schedule where id = 1"
        ).fetchone()
    if schedule is None or not backup_is_due(now, schedule["hour"], schedule["minute"], schedule["last_run_on"], schedule["enabled"]):
        return
    try:
        create_backup("scheduler")
    finally:
        with connection() as conn:
            conn.execute("update backup_schedule set last_run_on = %s, updated_at = now() where id = 1", (now.date(),))


def start_backup_scheduler(stop: threading.Event) -> None:
    global _scheduler_started
    if os.environ.get("TOOLKIT_BACKUP_SCHEDULER") != "1" or _scheduler_started:
        return
    _scheduler_started = True

    def loop() -> None:
        while not stop.wait(60):
            try:
                run_scheduled_backup()
            except Exception:
                print("Scheduled backup failed")

    threading.Thread(target=loop, name="backup-scheduler", daemon=True).start()


@router.get("/me")
def me(request: Request) -> dict:
    actor = current_actor(request)
    if actor is None:
        raise HTTPException(401, ADMIN)
    if not actor.permissions:
        raise HTTPException(403, ADMIN)
    return actor.public()


@router.get("/bootstrap")
def bootstrap_state(request: Request) -> dict:
    require_host(request)
    with connection() as conn:
        count = conn.execute("select count(*) as count from employees").fetchone()["count"]
    return {"needsBootstrap": int(count) == 0}


@router.post("/bootstrap")
async def bootstrap(request: Request) -> JSONResponse:
    if not host_admin_token_ok(request):
        raise HTTPException(403, "Create the first administrator on the host computer.")
    body = json_body(await request.json())
    require_confirm(body, "CREATE ADMIN")
    email = normalize_email(body.get("email"))
    name = normalize_name(body.get("displayName"))
    password = normalize_password(body.get("password"), required=True)
    with connection() as conn:
        conn.execute("select pg_advisory_xact_lock(7272742)")
        count = conn.execute("select count(*) as count from employees").fetchone()["count"]
        if int(count) != 0:
            raise HTTPException(409, "An administrator account already exists.")
        row = conn.execute(
            """insert into employees (email, display_name, role, password_hash)
               values (%s, %s, 'admin', %s)
               returning id""",
            (email, name, hash_password(password)),
        ).fetchone()
    token, actor = open_password_session(email, row["id"], request)
    write_audit(email, "employee.bootstrap", email, {"role": "admin"})
    response = JSONResponse(actor.public(), status_code=201)
    _attach_session(response, token)
    return response


@router.post("/login")
async def login(request: Request) -> JSONResponse:
    if os.environ.get("TOOLKIT_REMOTE_AUTH") == "1" and not host_admin_token_ok(request):
        raise HTTPException(403, "Sign in through Cloudflare Access.")
    body = json_body(await request.json())
    email = normalize_email(body.get("email"))
    password = normalize_password(body.get("password"), required=True)
    if not login_allowed(email):
        raise HTTPException(429, "Too many sign-in attempts. Try again later.")
    with connection() as conn:
        row = conn.execute(
            "select id, password_hash, role, revoked_at from employees where email = %s",
            (email,),
        ).fetchone()
    if row is None or row["revoked_at"] is not None or not verify_password(password, row["password_hash"]):
        login_failed(email)
        raise HTTPException(401, "The email or password was not accepted.")
    token, actor = open_password_session(email, row["id"], request)
    write_audit(email, "session.login", email, {})
    response = JSONResponse(actor.public())
    _attach_session(response, token)
    return response


@router.post("/logout")
def logout(request: Request) -> JSONResponse:
    actor = current_actor(request)
    if actor and actor.session_id:
        with connection() as conn:
            conn.execute("update admin_sessions set revoked_at = now() where id = %s", (actor.session_id,))
        write_audit(actor.email, "session.logout", actor.email, {})
    response = JSONResponse({"ok": True})
    for cookie_path in ("/api", "/api/admin"):
        response.delete_cookie(
            "toolkit_admin_session",
            path=cookie_path,
            samesite="strict",
            secure=os.environ.get("TOOLKIT_REMOTE_AUTH") == "1",
        )
    return response


def _attach_session(response: JSONResponse, token: str) -> None:
    response.set_cookie(
        "toolkit_admin_session",
        token,
        httponly=True,
        samesite="strict",
        secure=os.environ.get("TOOLKIT_REMOTE_AUTH") == "1",
        path="/api",
        max_age=8 * 3600,
    )


@router.get("/employees")
def employees(request: Request) -> list[dict]:
    require_permission(request, "employees.manage")
    return employee_rows()


@router.post("/employees", status_code=201)
async def create_employee(request: Request) -> dict:
    actor = require_permission(request, "employees.manage")
    body = json_body(await request.json())
    require_confirm(body, "CREATE")
    email = normalize_email(body.get("email"))
    name = normalize_name(body.get("displayName"))
    role = body.get("role")
    if role not in {"admin", "employee"}:
        raise HTTPException(400, "Choose an administrator or employee role.")
    password = normalize_password(body.get("password"), required=False)
    permissions = normalize_permissions(body.get("permissions"), role)
    password_hash = hash_password(password) if password else None
    try:
        with connection() as conn:
            row = conn.execute(
                """insert into employees (email, display_name, role, password_hash)
                   values (%s, %s, %s, %s)
                   returning id, email, display_name, role, revoked_at, created_at""",
                (email, name, role, password_hash),
            ).fetchone()
            for permission in permissions:
                conn.execute(
                    "insert into employee_permissions (employee_id, permission) values (%s, %s)",
                    (row["id"], permission),
                )
    except psycopg.errors.UniqueViolation as exc:
        raise HTTPException(409, "An account with that email already exists.") from exc
    write_audit(actor.email, "employee.create", email, {"role": role, "permissions": permissions})
    return {
        "id": row["id"],
        "email": row["email"],
        "displayName": row["display_name"],
        "role": row["role"],
        "permissions": list(PERMISSIONS) if role == "admin" else permissions,
        "revoked": False,
        "createdAt": row["created_at"].isoformat(),
    }


@router.patch("/employees/{employee_id}")
async def update_employee(employee_id: int, request: Request) -> dict:
    actor = require_permission(request, "employees.manage")
    body = json_body(await request.json())
    require_confirm(body, "SAVE")
    role = body.get("role")
    if role not in {"admin", "employee"}:
        raise HTTPException(400, "Choose an administrator or employee role.")
    name = normalize_name(body.get("displayName"))
    permissions = normalize_permissions(body.get("permissions"), role)
    password = normalize_password(body.get("password"), required=False)
    with connection() as conn:
        current = conn.execute("select id, email, role, revoked_at from employees where id = %s", (employee_id,)).fetchone()
        if current is None:
            raise HTTPException(404, "Employee was not found.")
        if current["role"] == "admin" and role != "admin" and current["revoked_at"] is None and active_admin_count(conn, employee_id) == 0:
            raise HTTPException(409, "Keep at least one active administrator.")
        if password:
            conn.execute(
                "update employees set display_name = %s, role = %s, password_hash = %s, updated_at = now() where id = %s",
                (name, role, hash_password(password), employee_id),
            )
        else:
            conn.execute(
                "update employees set display_name = %s, role = %s, updated_at = now() where id = %s",
                (name, role, employee_id),
            )
        conn.execute("delete from employee_permissions where employee_id = %s", (employee_id,))
        for permission in permissions:
            conn.execute(
                "insert into employee_permissions (employee_id, permission) values (%s, %s)",
                (employee_id, permission),
            )
    write_audit(actor.email, "employee.update", current["email"], {"role": role, "permissions": permissions, "credentialChanged": bool(password)})
    return next(item for item in employee_rows() if item["id"] == employee_id)


@router.post("/employees/{employee_id}/revoke")
async def revoke_employee(employee_id: int, request: Request) -> dict:
    actor = require_permission(request, "employees.manage")
    body = json_body(await request.json())
    require_confirm(body, "REVOKE")
    with connection() as conn:
        current = conn.execute("select id, email, role, revoked_at from employees where id = %s", (employee_id,)).fetchone()
        if current is None:
            raise HTTPException(404, "Employee was not found.")
        if current["email"] == actor.email:
            raise HTTPException(409, "You cannot revoke the account you are signed in with.")
        if current["role"] == "admin" and current["revoked_at"] is None and active_admin_count(conn, employee_id) == 0:
            raise HTTPException(409, "Keep at least one active administrator.")
        conn.execute("update employees set revoked_at = now(), updated_at = now() where id = %s", (employee_id,))
        conn.execute("update admin_sessions set revoked_at = now() where employee_id = %s and revoked_at is null", (employee_id,))
    write_audit(actor.email, "employee.revoke", current["email"], {})
    return {"ok": True}


@router.post("/employees/{employee_id}/reinstate")
async def reinstate_employee(employee_id: int, request: Request) -> dict:
    actor = require_permission(request, "employees.manage")
    body = json_body(await request.json())
    require_confirm(body, "RESTORE")
    with connection() as conn:
        current = conn.execute("select email from employees where id = %s", (employee_id,)).fetchone()
        if current is None:
            raise HTTPException(404, "Employee was not found.")
        conn.execute("update employees set revoked_at = null, updated_at = now() where id = %s", (employee_id,))
    write_audit(actor.email, "employee.reinstate", current["email"], {})
    return {"ok": True}


@router.get("/sessions")
def sessions(request: Request) -> list[dict]:
    require_permission(request, "sessions.manage")
    with connection() as conn:
        rows = conn.execute(
            """select id, email, source, created_at, last_seen_at, expires_at, client_ip
               from admin_sessions
               where revoked_at is null and expires_at > now()
               order by last_seen_at desc
               limit 100"""
        ).fetchall()
    return [
        {
            "id": row["id"],
            "email": row["email"],
            "source": row["source"],
            "createdAt": row["created_at"].isoformat(),
            "lastSeenAt": row["last_seen_at"].isoformat(),
            "expiresAt": row["expires_at"].isoformat(),
            "clientIp": row["client_ip"],
        }
        for row in rows
    ]


@router.post("/sessions/{session_id}/revoke")
async def revoke_session(session_id: int, request: Request) -> dict:
    actor = require_permission(request, "sessions.manage")
    body = json_body(await request.json())
    require_confirm(body, "REVOKE")
    with connection() as conn:
        row = conn.execute(
            "update admin_sessions set revoked_at = now() where id = %s and revoked_at is null returning email",
            (session_id,),
        ).fetchone()
    if row is None:
        raise HTTPException(404, "Session was not found.")
    write_audit(actor.email, "session.revoke", row["email"], {"sessionId": session_id})
    return {"ok": True}


@router.get("/audit")
def audit(request: Request) -> list[dict]:
    require_permission(request, "audit.read")
    with connection() as conn:
        rows = conn.execute(
            """select id, actor_email, action, target, detail, created_at
               from audit_events order by created_at desc limit 200"""
        ).fetchall()
    return [
        {
            "id": row["id"],
            "actorEmail": row["actor_email"],
            "action": row["action"],
            "target": row["target"],
            "detail": public_detail(row["detail"] or {}),
            "createdAt": row["created_at"].isoformat(),
        }
        for row in rows
    ]


@router.get("/storage")
def storage(request: Request) -> dict:
    require_permission(request, "database.monitor")
    with connection() as conn:
        size = conn.execute("select pg_database_size(current_database()) as bytes").fetchone()
        tables = conn.execute(
            """select c.relname as name, pg_total_relation_size(c.oid) as bytes
               from pg_class c
               join pg_namespace n on n.oid = c.relnamespace
               where n.nspname = 'public' and c.relkind = 'r'
               order by bytes desc"""
        ).fetchall()
    return {"databaseBytes": int(size["bytes"]), "tables": [{"name": row["name"], "bytes": int(row["bytes"])} for row in tables]}


@router.get("/database")
def database(request: Request) -> dict:
    require_permission(request, "database.monitor")
    mode = os.environ.get("TOOLKIT_DATABASE_MODE", "local")
    described = describe_database(os.environ.get("DATABASE_URL", ""), "remote" if mode == "remote" else "local")
    described["pending"] = False
    directory = config_dir()
    if directory and (directory / "database-pending.json").is_file():
        described["pending"] = True
    return described


@router.post("/database/test")
async def test_database(request: Request) -> dict:
    actor = current_actor(request)
    if actor is None:
        raise HTTPException(401, ADMIN)
    body = json_body(await request.json() if request.headers.get("content-length") not in {None, "0"} else {})
    if body:
        require_permission(request, "database.configure")
        mode = body.get("mode", "remote")
        try:
            port = int(body.get("port", 0) or 0)
        except (TypeError, ValueError) as exc:
            raise HTTPException(400, "Enter the database port.") from exc
        url = build_database_url(
            str(mode),
            str(body.get("host", "")),
            port,
            str(body.get("database", "")),
            str(body.get("user", "")),
            str(body.get("password", "")),
            str(body.get("sslMode", "require")),
        )
    else:
        require_permission(request, "database.monitor")
        url = database_url()
    problem = probe_database(url)
    write_audit(actor.email, "database.test", str(body.get("host", "current")) if body else "current", {"ok": problem is None})
    if problem:
        return {"ok": False, "message": problem}
    return {"ok": True, "message": "The database accepted the connection."}


@router.post("/database")
async def save_database(request: Request) -> dict:
    actor = require_permission(request, "database.configure")
    body = json_body(await request.json())
    require_confirm(body, "MIGRATE")
    directory = config_dir()
    if directory is None:
        raise HTTPException(400, "Database hosting changes are applied on the host computer.")
    mode = body.get("mode")
    if mode not in {"local", "remote"}:
        raise HTTPException(400, "Choose local Docker hosting or a remote server.")
    try:
        port = int(body.get("port", 5432) or 5432)
    except (TypeError, ValueError) as exc:
        raise HTTPException(400, "Enter the database port.") from exc
    url = build_database_url(
        mode,
        str(body.get("host", "")),
        port,
        str(body.get("database", "")),
        str(body.get("user", "")),
        str(body.get("password", "")),
        str(body.get("sslMode", "disable" if mode == "local" else "require")),
    )
    problem = probe_database(url)
    if problem:
        raise HTTPException(400, problem)
    public = describe_database(url, mode)
    (directory / "database-pending.json").write_text(json.dumps(public), encoding="utf-8")
    write_private(directory / "database-pending.secret", url)
    write_audit(actor.email, "database.migrate", public["host"], {"mode": mode, "port": public["port"], "database": public["name"], "user": public["user"], "sslMode": public["sslMode"]})
    return {"pending": True, **public}


@router.get("/backups")
def backups(request: Request) -> dict:
    require_permission(request, "database.backup")
    with connection() as conn:
        schedule = conn.execute(
            "select enabled, hour, minute, retention_count from backup_schedule where id = 1"
        ).fetchone()
    return {
        "backups": list_backups(),
        "schedule": {
            "enabled": schedule["enabled"],
            "hour": schedule["hour"],
            "minute": schedule["minute"],
            "retentionCount": schedule["retention_count"],
        },
    }


@router.post("/backups", status_code=201)
async def make_backup(request: Request) -> dict:
    actor = require_permission(request, "database.backup")
    body = json_body(await request.json())
    require_confirm(body, "BACKUP")
    return create_backup(actor.email)


@router.put("/backups/schedule")
async def save_schedule(request: Request) -> dict:
    actor = require_permission(request, "database.backup")
    body = json_body(await request.json())
    require_confirm(body, "SAVE")
    try:
        hour = int(body.get("hour"))
        minute = int(body.get("minute"))
        retention = int(body.get("retentionCount"))
    except (TypeError, ValueError) as exc:
        raise HTTPException(400, "Enter the backup hour, minute, and number of backups to keep.") from exc
    enabled = body.get("enabled") is True
    if hour not in range(24) or minute not in range(60) or retention not in range(1, 91):
        raise HTTPException(400, "Enter the backup hour, minute, and number of backups to keep.")
    with connection() as conn:
        conn.execute(
            """update backup_schedule
               set enabled = %s, hour = %s, minute = %s, retention_count = %s, updated_at = now()
               where id = 1""",
            (enabled, hour, minute, retention),
        )
    write_audit(actor.email, "backup.schedule", "schedule", {"enabled": enabled, "hour": hour, "minute": minute, "retentionCount": retention})
    return {"enabled": enabled, "hour": hour, "minute": minute, "retentionCount": retention}


@router.post("/backups/{backup_id}/restore")
async def restore(backup_id: str, request: Request) -> dict:
    actor = require_permission(request, "database.restore")
    backup_id = valid_backup_id(backup_id)
    body = json_body(await request.json())
    require_confirm(body, backup_id)
    restore_backup(actor.email, backup_id)
    return {"ok": True}


@router.post("/services/{service}/{action}")
async def enqueue_service(service: str, action: str, request: Request) -> dict:
    service, action = service_action(service, action)
    permission = "remote.control" if service == "tunnel" else "services.control"
    actor = require_permission(request, permission)
    body = json_body(await request.json())
    require_confirm(body, ACTIONS[action])
    with connection() as conn:
        row = conn.execute(
            """insert into service_commands (service, action, requested_by)
               values (%s, %s, %s)
               returning id, status""",
            (service, action, actor.email),
        ).fetchone()
    write_audit(actor.email, f"service.{action}", service, {})
    return {"id": row["id"], "service": service, "action": action, "status": row["status"]}


@router.get("/services")
def service_board(request: Request) -> dict:
    actor = current_actor(request)
    allowed = {"services.control", "services.logs", "remote.control"}
    if actor is None or not allowed.intersection(actor.permissions):
        raise HTTPException(401 if actor is None else 403, ADMIN)
    with connection() as conn:
        statuses = conn.execute("select service, status, detail, updated_at from service_status order by service").fetchall()
        commands = conn.execute(
            """select id, service, action, requested_by, status, detail, created_at
               from service_commands order by created_at desc limit 20"""
        ).fetchall()
    return {
        "services": [
            {"name": row["service"], "status": row["status"], "detail": redact_text(row["detail"]), "updatedAt": row["updated_at"].isoformat()}
            for row in statuses
        ],
        "commands": [
            {
                "id": row["id"],
                "service": row["service"],
                "action": row["action"],
                "requestedBy": row["requested_by"],
                "status": row["status"],
                "detail": redact_text(row["detail"]),
                "createdAt": row["created_at"].isoformat(),
            }
            for row in commands
        ],
    }


@router.post("/host/commands/claim")
def claim_command(request: Request) -> dict:
    require_host(request)
    with connection() as conn:
        row = conn.execute(
            """update service_commands set status = 'running'
               where id = (
                 select id from service_commands
                 where status = 'pending'
                 order by created_at
                 for update skip locked
                 limit 1
               )
               returning id, service, action"""
        ).fetchone()
    if row is None:
        return {"command": None}
    return {"command": {"id": row["id"], "service": row["service"], "action": row["action"]}}


@router.post("/host/commands/{command_id}/complete")
async def complete_command(command_id: int, request: Request) -> dict:
    require_host(request)
    body = json_body(await request.json())
    status = body.get("status")
    if status not in {"succeeded", "failed"}:
        raise HTTPException(400, "The service result was not recognized.")
    detail = redact_text(str(body.get("detail", ""))[:300])
    with connection() as conn:
        row = conn.execute(
            """update service_commands
               set status = %s, detail = %s, finished_at = now()
               where id = %s and status = 'running'
               returning service, action, requested_by""",
            (status, detail, command_id),
        ).fetchone()
    if row is None:
        raise HTTPException(404, "Service command was not found.")
    write_audit(row["requested_by"], f"service.{row['action']}.finished", row["service"], {"status": status})
    return {"ok": True}


@router.post("/host/status")
async def report_status(request: Request) -> dict:
    require_host(request)
    body = json_body(await request.json())
    services = body.get("services")
    if not isinstance(services, list):
        raise HTTPException(400, "Service status must be a list.")
    with connection() as conn:
        for item in services:
            if not isinstance(item, dict) or item.get("name") not in {"postgres", "fastapi", "tunnel"}:
                raise HTTPException(400, "Service status was not recognized.")
            status = item.get("status")
            if status not in {"stopped", "starting", "running", "error"}:
                raise HTTPException(400, "Service status was not recognized.")
            detail = redact_text(str(item.get("detail", ""))[:300])
            conn.execute(
                """insert into service_status (service, status, detail, updated_at)
                   values (%s, %s, %s, now())
                   on conflict (service) do update
                     set status = excluded.status, detail = excluded.detail, updated_at = now()""",
                (item["name"], status, detail),
            )
    return {"ok": True}


@router.get("/logs")
def logs(request: Request) -> dict:
    require_permission(request, "services.logs")
    raw = os.environ.get("TOOLKIT_SERVICE_LOG", "").strip()
    if not raw:
        return {"logTail": ""}
    path = Path(raw)
    if not path.is_file():
        return {"logTail": ""}
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()[-80:]
    return {"logTail": redact_text("\n".join(lines))}
