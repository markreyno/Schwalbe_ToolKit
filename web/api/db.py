import os
from pathlib import Path

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

MIGRATIONS = Path(__file__).resolve().parent.parent / "migrations"
# Matches web/docker-compose.yml. The container listens on localhost only.
LOCAL_DATABASE_URL = "postgresql://schwalbe:schwalbe@127.0.0.1:5432/schwalbe_toolkit"
_pool: ConnectionPool | None = None


def database_url() -> str:
    configured = os.environ.get("DATABASE_URL", "").strip()
    if configured:
        return configured
    if os.environ.get("TOOLKIT_WEB_ENV") == "production":
        raise RuntimeError("DATABASE_URL is required.")
    return LOCAL_DATABASE_URL


def open_pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(
            database_url(),
            min_size=1,
            max_size=5,
            kwargs={"row_factory": dict_row},
            open=True,
        )
        migrate(_pool)
    return _pool


def close_pool() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


def connection():
    return open_pool().connection()


def migrate(pool: ConnectionPool) -> None:
    files = sorted(path for path in MIGRATIONS.glob("*.sql"))
    with pool.connection() as conn:
        conn.execute("set lock_timeout = '60s'")
        conn.execute("select pg_advisory_xact_lock(7272741)")
        conn.execute(
            """create table if not exists schema_migrations (
                 name text primary key,
                 applied_at timestamptz not null default now()
               )"""
        )
        done = {row["name"] for row in conn.execute("select name from schema_migrations").fetchall()}
        for path in files:
            if path.name in done:
                continue
            with conn.transaction():
                for statement in sql_statements(path.read_text(encoding="utf-8")):
                    conn.execute(statement)
                conn.execute("insert into schema_migrations (name) values (%s)", (path.name,))


def sql_statements(script: str) -> list[str]:
    statements: list[str] = []
    current: list[str] = []
    in_string = False
    index = 0
    while index < len(script):
        char = script[index]
        if char == "'":
            if in_string and index + 1 < len(script) and script[index + 1] == "'":
                current.append("''")
                index += 2
                continue
            in_string = not in_string
        if char == ";" and not in_string:
            statement = "".join(current).strip()
            if statement:
                statements.append(statement)
            current = []
        else:
            current.append(char)
        index += 1
    tail = "".join(current).strip()
    if tail:
        statements.append(tail)
    return statements
