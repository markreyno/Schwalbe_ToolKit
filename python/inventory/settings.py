import os
from dataclasses import dataclass


def normalize_database_url(url):
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    if url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    return url


@dataclass(frozen=True)
class Settings:
    database_url: str
    secret: str
    admin_username: str
    admin_password: str
    host: str
    port: int
    dev: bool
    iterations: int

    @classmethod
    def from_env(cls):
        dev = os.environ.get("INVENTORY_DEV", "").strip().lower() in {"1", "true", "yes"}
        database_url = normalize_database_url(os.environ.get("DATABASE_URL", "").strip())
        if not database_url.startswith("postgresql+psycopg://"):
            raise RuntimeError("DATABASE_URL must be a PostgreSQL connection string for the shared inventory database.")
        secret = os.environ.get("INVENTORY_SECRET", "").strip()
        if len(secret) < 16:
            if not dev:
                raise RuntimeError("INVENTORY_SECRET must be at least 16 characters.")
            secret = "dev-only-inventory-secret"
        admin_password = os.environ.get("INVENTORY_ADMIN_PASSWORD", "").strip()
        if len(admin_password) < 8:
            if not dev:
                raise RuntimeError("INVENTORY_ADMIN_PASSWORD must be at least 8 characters. It is used only when the database has no users yet.")
            admin_password = "schwalbe-dev"
        port_text = os.environ.get("INVENTORY_PORT", "8080").strip()
        if not port_text.isdigit() or not (1 <= int(port_text) <= 65535):
            raise RuntimeError("INVENTORY_PORT must be a port number.")
        username = os.environ.get("INVENTORY_ADMIN_USER", "admin").strip().lower() or "admin"
        return cls(
            database_url=database_url,
            secret=secret,
            admin_username=username,
            admin_password=admin_password,
            host=os.environ.get("INVENTORY_HOST", "0.0.0.0").strip() or "0.0.0.0",
            port=int(port_text),
            dev=dev,
            iterations=200_000,
        )
