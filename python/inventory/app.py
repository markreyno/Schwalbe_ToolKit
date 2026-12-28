import hashlib
import secrets
from pathlib import Path
import sys
import traceback
from typing import Literal, Optional

from fastapi import Depends, FastAPI, Header, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.responses import Response as StarletteResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import event, inspect, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import sessionmaker
from starlette.exceptions import HTTPException as StarletteHTTPException
from fastapi.exceptions import RequestValidationError

from sqlalchemy.schema import CreateIndex

from inventory import service
from inventory.errors import ApiError
from inventory.models import AuditEvent, Base, User, area_bay_index, global_label_index
from inventory.security import make_token, read_user_id
from inventory.settings import Settings


class LoginIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    username: str
    password: str


class UserIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    username: str
    password: str = Field(min_length=8, max_length=200)
    role: Literal["admin", "employee"]
    display_name: str = ""


class UserPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    display_name: Optional[str] = None
    password: Optional[str] = None
    role: Optional[Literal["admin", "employee"]] = None
    active: Optional[bool] = None


class ProductLabelIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    single_barcode: str
    package_barcode: str
    product_name: str
    description: str
    part_number: str
    pieces: int = Field(strict=True, ge=2, le=10_000_000)


class ProductIn(ProductLabelIn):
    product_family: str = ""
    product_type: str = ""
    expected_qty: int = 0


class BarcodeChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    original: Optional[str] = None
    original_pieces: Optional[int] = None
    barcode: str
    pieces: int = Field(strict=True, ge=1, le=10_000_000)


class ProductPatch(BaseModel):
    barcode_changes: list[BarcodeChange] = Field(default_factory=list)
    product_name: Optional[str] = None
    model_config = ConfigDict(extra="forbid")
    part_number: str
    description: Optional[str] = None
    product_family: Optional[str] = None
    product_type: Optional[str] = None
    expected_qty: Optional[int] = None


class ScanIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    barcode: str
    area: Optional[str] = None


class PalletIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    part_number: str
    quantity: int
    slot_label: str = ""


class LooseIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    part_number: str
    quantity: int


class FolderIn(BaseModel):
    name: str


class MoveListIn(BaseModel):
    folder_id: Optional[str]


class CountListIn(BaseModel):
    folder_id: Optional[str] = None
    model_config = ConfigDict(extra="forbid")
    name: str
    hide_expected: bool = False
    part_numbers: list[str] = Field(default_factory=list)
    product_family: str = ""
    product_type: str = ""


class ScanEditIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    packages: int = Field(ge=1, le=1_000_000)
    version: int = Field(ge=1)


class ScanRemoveIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    action: Literal["remove"]
    version: int = Field(ge=1)


class BayScanIn(BaseModel):
    counter_id: Optional[str] = None
    part_number: Optional[str] = None
    pieces: Optional[int] = None
    model_config = ConfigDict(extra="forbid")
    area: str
    bay: str
    mode: Literal["auto", "product", "bay"] = "product"
    code: str
    idempotency_key: str


class CountLineIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    part_number: str
    quantity: int
    kind: Literal["pallet", "loose", "unfound"]
    pallet_key: str = ""


class SubmitIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    team_name: str
    member_one: str
    member_two: str
    idempotency_key: str
    location_barcode: Optional[str] = None
    lines: list[CountLineIn] = Field(min_length=1, max_length=200)


class RecountIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    part_numbers: list[str] = Field(min_length=1)
    reason: str


class ListPartIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    part_number: str


class ListExpectedIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    part_number: str
    expected_qty: int


def _ensure_count_item_lock_columns(engine):
    inspector = inspect(engine)
    if "count_list_items" not in inspector.get_table_names():
        return
    columns = {column["name"] for column in inspector.get_columns("count_list_items")}
    statements = []
    if "locked" not in columns:
        if engine.dialect.name == "sqlite":
            statements.append("ALTER TABLE count_list_items ADD COLUMN locked BOOLEAN NOT NULL DEFAULT 0")
        else:
            statements.append("ALTER TABLE count_list_items ADD COLUMN locked BOOLEAN NOT NULL DEFAULT FALSE")
    if "locked_at" not in columns:
        statements.append("ALTER TABLE count_list_items ADD COLUMN locked_at TIMESTAMP WITH TIME ZONE")
    if "locked_by" not in columns:
        statements.append("ALTER TABLE count_list_items ADD COLUMN locked_by VARCHAR(36)")
    if not statements:
        return
    with engine.begin() as connection:
        for statement in statements:
            connection.execute(text(statement))


def _enable_sqlite_fk(engine):
    if engine.dialect.name != "sqlite":
        return

    @event.listens_for(engine, "connect")
    def _fk(dbapi_connection, _record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


def _preserve_inventory_audit(engine):
    # Older standalone databases used the same name as the website's admin log.
    # Never rename or copy the website table, which has a different schema.
    with engine.begin() as conn:
        schema = inspect(conn)
        if schema.has_table("inventory_audit_events") or not schema.has_table("audit_events"):
            return
        columns = {column["name"] for column in schema.get_columns("audit_events")}
        if "actor_email" not in columns and set(AuditEvent.__table__.columns.keys()) <= columns:
            conn.execute(text("ALTER TABLE audit_events RENAME TO inventory_audit_events"))


def create_app(settings, engine=None, *, standalone=False):
    if engine is None:
        from sqlalchemy import create_engine
        if not settings.database_url.startswith("postgresql+psycopg://"):
            raise RuntimeError("DATABASE_URL must be a PostgreSQL connection string for the shared inventory database.")
        engine = create_engine(settings.database_url, pool_pre_ping=True, pool_size=10, max_overflow=20)
    _enable_sqlite_fk(engine)
    _preserve_inventory_audit(engine)
    Base.metadata.create_all(engine)
    if "folder_id" not in {col["name"] for col in inspect(engine).get_columns("count_lists")}:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE count_lists ADD COLUMN folder_id VARCHAR(36) REFERENCES count_folders(id)"))
    # create_all skips indexes on existing tables. Install both narrower constraints
    # before retiring the old global index, keeping existing location IDs intact.
    with engine.begin() as conn:
        conn.execute(CreateIndex(area_bay_index, if_not_exists=True))
        conn.execute(CreateIndex(global_label_index, if_not_exists=True))
        conn.execute(text("DROP INDEX IF EXISTS uq_locations_barcode_ci"))
    if "product_name" not in {col["name"] for col in inspect(engine).get_columns("products")}:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE products ADD COLUMN product_name VARCHAR(160) NOT NULL DEFAULT ''"))
            conn.execute(text("""
                UPDATE products SET product_name = COALESCE((
                    SELECT product_name FROM product_barcodes
                    WHERE product_barcodes.part_number = products.part_number
                    ORDER BY barcode LIMIT 1
                ), '')
            """))
    _ensure_count_item_lock_columns(engine)
    session_factory = sessionmaker(bind=engine, expire_on_commit=False, future=True)

    def open_session():
        db = session_factory()
        db.info["iterations"] = settings.iterations
        return db

    with session_factory.begin() as db:
        service.restore_scan_history(db)

    if standalone:
        service.seed_admin(open_session, settings)
    app = FastAPI(title="Schwalbe Inventory", version="1.0.0")
    app.state.settings = settings
    app.state.engine = engine
    app.state.session_factory = open_session

    @app.exception_handler(ApiError)
    async def api_error(_request, exc):
        return JSONResponse(status_code=exc.status, content={"detail": exc.detail})

    @app.exception_handler(RequestValidationError)
    async def validation_error(_request, exc):
        parts = []
        for error in exc.errors():
            location = " ".join(str(item) for item in error.get("loc", []) if item != "body")
            message = error.get("msg", "Check this value.")
            parts.append("{}: {}".format(location, message) if location else message)
        return JSONResponse(status_code=422, content={"detail": "; ".join(parts) or "Check the form and try again."})

    @app.exception_handler(Exception)
    async def unexpected(_request, exc):
        if isinstance(exc, StarletteHTTPException):
            detail = exc.detail if isinstance(exc.detail, str) else "Request failed."
            return JSONResponse(status_code=exc.status_code, content={"detail": detail})
        traceback.print_exc(file=sys.stderr)
        return JSONResponse(status_code=500, content={"detail": "The inventory service hit an unexpected error."})

    def get_db(request: Request):
        db = request.app.state.session_factory()
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def current_user(request: Request, db=Depends(get_db), authorization: Optional[str] = Header(default=None)):
        if not standalone and request.headers.get("x-inventory-key"):
            from urllib.parse import unquote
            key = getattr(app.state, "web_key", "")
            if (not key or not request.client or request.client.host != "127.0.0.1"
                    or request.headers.get("origin")
                    or not secrets.compare_digest(key.encode(), request.headers["x-inventory-key"].encode())):
                raise ApiError(403, "Invalid website connection.")
            # Only the website supplies the authenticated identity and current role.
            identity = hashlib.sha256(request.headers["x-inventory-subject"].encode()).hexdigest()[:32]
            role = request.headers["x-inventory-role"]
            name = unquote(request.headers["x-inventory-name"])[:80]
            user = service.ensure_hub_user(db, f"emp-{identity}@localhost", role, settings, name)
            user.role = role
            user.display_name = name
            return user
        if not authorization or not authorization.lower().startswith("bearer "):
            raise ApiError(401, "Sign in again.")
        user_id = read_user_id(authorization.split(" ", 1)[1].strip(), request.app.state.settings.secret)
        user = db.get(User, user_id)
        if user is None or not user.active:
            raise ApiError(401, "Sign in again.")
        if not standalone:
            key = getattr(app.state, "desktop_key", "")
            identity = hashlib.sha256(key.encode()).hexdigest()[:24]
            if not key or user.username != f"desktop-admin-{identity}":
                raise ApiError(401, "Sign in through the toolkit.")
        return user

    def admin_user(user: User = Depends(current_user)):
        if user.role != "admin":
            raise ApiError(403, "Administrator permission is required.")
        return user

    @app.middleware("http")
    async def no_store(request: Request, call_next):
        response = await call_next(request)
        if request.url.path.startswith("/api"):
            response.headers["Cache-Control"] = "no-store"
        return response

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Content-Disposition"],
    )

    @app.get("/api/health")
    def health(request: Request):
        try:
            with request.app.state.engine.connect() as connection:
                # Validate every mapped sign-in column without reading or creating accounts.
                for model in (User, AuditEvent):
                    connection.execute(select(model).limit(0)).close()
        except SQLAlchemyError:
            return JSONResponse(status_code=503, content={"ok": False, "detail": "Inventory account or audit storage unavailable."})
        return {"ok": True, "database": request.app.state.engine.dialect.name, "areas": service.areas()}

    @app.post("/api/auth/desktop-session")
    def desktop_session(request: Request, db=Depends(get_db), x_desktop_key: str = Header(default="")):
        key = getattr(request.app.state, "desktop_key", None)
        if not key or not secrets.compare_digest(key.encode(), x_desktop_key.encode()):
            raise ApiError(403, "Desktop access unavailable.")
        identity = hashlib.sha256(key.encode()).hexdigest()[:24]
        user = service.ensure_hub_user(db, f"desktop-admin-{identity}@localhost", "admin", settings, "Desktop administrator")
        if user.role != "admin":
            raise ApiError(403, "Desktop administrator access is disabled.")
        db.commit()
        return {"token": make_token(user.id, settings.secret), "user": service.user_payload(user)}

    @app.get("/api/auth/me")
    def me(user: User = Depends(current_user)):
        return service.user_payload(user)

    if standalone:
        @app.post("/api/auth/login")
        def login(body: LoginIn, request: Request, db=Depends(get_db)):
            user = service.authenticate(db, body.username, body.password, request.app.state.settings)
            token = make_token(user.id, request.app.state.settings.secret)
            return {"token": token, "user": service.user_payload(user)}

        @app.get("/api/users")
        def users(_admin: User = Depends(admin_user), db=Depends(get_db)):
            return service.list_users(db)

        @app.post("/api/users")
        def post_user(body: UserIn, admin: User = Depends(admin_user), db=Depends(get_db)):
            return service.create_user(db, admin, body.username, body.password, body.role, body.display_name)

        @app.patch("/api/users/{user_id}")
        def patch_user(user_id: str, body: UserPatch, admin: User = Depends(admin_user), db=Depends(get_db)):
            return service.update_user(db, admin, user_id, body.model_dump(exclude_unset=True))

    @app.post("/api/locations/scan")
    def scan(body: ScanIn, user: User = Depends(current_user), db=Depends(get_db)):
        return service.scan_location(db, user, body.barcode, body.area)

    @app.get("/api/locations")
    def locations(area: Optional[str] = None, _user: User = Depends(current_user), db=Depends(get_db)):
        return service.list_locations(db, area)

    @app.get("/api/locations/{location_id}")
    def location(location_id: str, _user: User = Depends(current_user), db=Depends(get_db)):
        return service.get_location(db, location_id)

    @app.post("/api/locations/{location_id}/pallets")
    def post_pallet(location_id: str, body: PalletIn, user: User = Depends(current_user), db=Depends(get_db)):
        return service.add_pallet(db, user, location_id, body.part_number, body.quantity, body.slot_label)

    @app.patch("/api/pallets/{pallet_id}")
    def patch_pallet(pallet_id: str, body: PalletIn, user: User = Depends(current_user), db=Depends(get_db)):
        return service.update_pallet(db, user, pallet_id, body.quantity, body.slot_label)

    @app.delete("/api/pallets/{pallet_id}")
    def remove_pallet(pallet_id: str, user: User = Depends(current_user), db=Depends(get_db)):
        return service.delete_pallet(db, user, pallet_id)

    @app.put("/api/locations/{location_id}/loose")
    def put_loose(location_id: str, body: LooseIn, user: User = Depends(current_user), db=Depends(get_db)):
        return service.upsert_loose(db, user, location_id, body.part_number, body.quantity)

    @app.delete("/api/locations/{location_id}/loose")
    def remove_loose(location_id: str, part_number: str, user: User = Depends(current_user), db=Depends(get_db)):
        return service.delete_loose(db, user, location_id, part_number)

    @app.get("/api/products")
    def products(
        q: str = "",
        family: str = "",
        product_type: str = "",
        limit: int = Query(default=50, ge=1, le=200),
        offset: int = Query(default=0, ge=0),
        user: User = Depends(current_user),
        db=Depends(get_db),
    ):
        return service.search_products(db, user, q, family, product_type, limit, offset)

    @app.get("/api/products/facets")
    def facets(family: str = "", _user: User = Depends(current_user), db=Depends(get_db)):
        return service.product_facets(db, family)

    @app.post("/api/products/labels", status_code=201)
    def add_label(body: ProductLabelIn, admin: User = Depends(admin_user), db=Depends(get_db)):
        part = service.clean_part(body.part_number)
        service.save_barcode_pair(
            db, admin, body.single_barcode, body.package_barcode,
            service.clean_text(body.product_name, "a product name", 160, required=True),
            service.clean_text(body.description, "a description", 400, required=True),
            part, body.pieces, create_only=True,
        )
        return service.product_payload(service.find_product(db, part), True)

    @app.post("/api/products")
    def post_product(body: ProductIn, admin: User = Depends(admin_user), db=Depends(get_db)):
        payload, _created = service.save_product(db, admin, body.part_number, body.description, body.product_family, body.product_type, body.expected_qty, True)
        service.save_barcode_pair(db, admin, body.single_barcode, body.package_barcode,
                                  service.clean_text(body.product_name, "a product name", 160, required=True),
                                  body.description, service.clean_part(body.part_number), body.pieces)
        return service.product_payload(service.find_product(db, body.part_number), True)

    @app.patch("/api/products")
    def patch_product(body: ProductPatch, admin: User = Depends(admin_user), db=Depends(get_db)):
        current = service.find_product(db, body.part_number)
        if current is None:
            raise ApiError(404, "Product was not found. Import the AP+ report or add the product first.")
        payload, _created = service.save_product(
            db, admin, current.part_number,
            current.description if body.description is None else body.description,
            current.product_family if body.product_family is None else body.product_family,
            current.product_type if body.product_type is None else body.product_type,
            current.expected_qty if body.expected_qty is None else body.expected_qty,
            False, product_name=body.product_name,
        )
        if body.barcode_changes:
            return service.update_barcodes(db, admin, current, body.barcode_changes)
        return payload

    @app.get("/api/products/scan")
    def scan_product(barcode: str, _user: User = Depends(current_user), db=Depends(get_db)):
        label = db.get(service.ProductBarcode, service.clean_barcode(barcode))
        if not label:
            raise ApiError(404, "Unknown product barcode. Check the side label or import it first.")
        return {**service.barcode_payload(label), "description": db.get(service.Product, label.part_number).description}

    @app.post("/api/products/import")
    async def import_file(file: UploadFile, admin: User = Depends(admin_user), db=Depends(get_db)):
        if file.filename and not file.filename.lower().endswith(".xlsx"):
            raise ApiError(400, "Upload an Excel .xlsx file exported from AP+.")
        content = await file.read(10 * 1024 * 1024 + 1)
        return service.import_products(db, admin, content)

    @app.post("/api/count-lists")
    def post_count_list(body: CountListIn, admin: User = Depends(admin_user), db=Depends(get_db)):
        return service.create_count_list(db, admin, body.name, body.hide_expected, body.part_numbers, body.product_family, body.product_type, body.folder_id)

    @app.get("/api/count-lists")
    def count_lists(scope: str = "", user: User = Depends(current_user), db=Depends(get_db)):
        if user.role != "admin" and scope in {"", "all"}:
            scope = "available"
        if user.role == "admin" and scope == "":
            scope = "all"
        return service.list_count_lists(db, user, scope)

    @app.get("/api/count-lists/folders")
    def folders(admin: User = Depends(admin_user), db=Depends(get_db)):
        return service.count_folders(db)

    @app.post("/api/count-lists/folders")
    def add_folder(body: FolderIn, admin: User = Depends(admin_user), db=Depends(get_db)):
        return service.create_folder(db, admin, body.name)

    @app.patch("/api/count-lists/{list_id}/folder")
    def move_list(list_id: str, body: MoveListIn, admin: User = Depends(admin_user), db=Depends(get_db)):
        return service.move_list(db, admin, list_id, body.folder_id)

    @app.get("/api/count-lists/master")
    def master(folder: str = "all", admin: User = Depends(admin_user), db=Depends(get_db)):
        return service.master_count(db, folder)

    @app.get("/api/count-lists/{list_id}")
    def count_list(list_id: str, user: User = Depends(current_user), db=Depends(get_db)):
        return service.get_count_list(db, user, list_id)

    @app.post("/api/count-lists/{list_id}/open")
    def open_list(list_id: str, admin: User = Depends(admin_user), db=Depends(get_db)):
        return service.open_count_list(db, admin, list_id)

    @app.delete("/api/count-lists/{list_id}")
    def delete_list(list_id: str, admin: User = Depends(admin_user), db=Depends(get_db)):
        return service.delete_count_list(db, admin, list_id)

    @app.post("/api/count-lists/{list_id}/review")
    def review_list(list_id: str, admin: User = Depends(admin_user), db=Depends(get_db)):
        return service.review_count_list(db, admin, list_id)

    @app.post("/api/count-lists/{list_id}/recount")
    def recount_list(list_id: str, body: RecountIn, admin: User = Depends(admin_user), db=Depends(get_db)):
        return service.recount_count_list(db, admin, list_id, body.part_numbers, body.reason)

    @app.post("/api/count-lists/{list_id}/approve")
    def approve_list(list_id: str, admin: User = Depends(admin_user), db=Depends(get_db)):
        return service.approve_count_list(db, admin, list_id)

    @app.post("/api/count-lists/{list_id}/lock")
    def lock_item(list_id: str, body: ListPartIn, user: User = Depends(current_user), db=Depends(get_db)):
        return service.lock_count_item(db, user, list_id, body.part_number)

    @app.post("/api/count-lists/{list_id}/unlock")
    def unlock_item(list_id: str, body: ListPartIn, user: User = Depends(current_user), db=Depends(get_db)):
        return service.unlock_count_item(db, user, list_id, body.part_number)

    @app.post("/api/count-lists/{list_id}/expected")
    def set_expected(list_id: str, body: ListExpectedIn, admin: User = Depends(admin_user), db=Depends(get_db)):
        return service.set_list_expected(db, admin, list_id, body.part_number, body.expected_qty)

    @app.post("/api/count-lists/{list_id}/expected/import")
    async def import_expected(list_id: str, file: UploadFile, admin: User = Depends(admin_user), db=Depends(get_db)):
        if file.filename and not file.filename.lower().endswith(".xlsx"):
            raise ApiError(400, "Upload an Excel .xlsx file exported from AP+.")
        content = await file.read(10 * 1024 * 1024 + 1)
        return service.import_list_expected(db, admin, list_id, content)

    @app.patch("/api/count-lists/{list_id}/scans/{scan_id}")
    def edit_scan(list_id: str, scan_id: str, body: ScanEditIn | ScanRemoveIn, user: User = Depends(current_user), db=Depends(get_db)):
        packages = None if isinstance(body, ScanRemoveIn) else body.packages
        return service.edit_scan(db, user, list_id, scan_id, packages, body.version)

    @app.post("/api/count-lists/{list_id}/scan")
    def bay_scan(list_id: str, body: BayScanIn, user: User = Depends(current_user), db=Depends(get_db)):
        if body.counter_id is not None and body.counter_id != user.id:
            raise ApiError(403, "Sign in as the original counter to sync these scans.")
        return service.scan_count_item(db, user, list_id, body.area, body.bay, body.code,
                                       body.idempotency_key, body.mode, body.part_number, body.pieces)

    @app.post("/api/count-lists/{list_id}/entries")
    def entries(list_id: str, body: SubmitIn, user: User = Depends(current_user), db=Depends(get_db)):
        return service.submit_entries(
            db, user, list_id, body.team_name, body.member_one, body.member_two,
            body.idempotency_key, body.location_barcode, [line.model_dump() for line in body.lines],
        )

    @app.get("/api/count-lists/{list_id}/progress")
    def progress(list_id: str, user: User = Depends(current_user), db=Depends(get_db)):
        return service.get_count_list(db, user, list_id)

    @app.get("/api/count-lists/{list_id}/export")
    def export_list(list_id: str, admin: User = Depends(admin_user), db=Depends(get_db)):
        content, filename = service.export_count(db, admin, list_id)
        return Response(
            content=content,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": 'attachment; filename="{}"'.format(filename)},
        )

    @app.get("/api/audit")
    def audit(limit: int = Query(default=100, ge=1, le=500), offset: int = Query(default=0, ge=0), _admin: User = Depends(admin_user), db=Depends(get_db)):
        return service.list_audit(db, limit, offset)

    static_dir = __import__("pathlib").Path(__file__).resolve().parent / "static"
    if standalone and static_dir.exists():
        app.mount("/", InventoryWebsite(directory=static_dir, html=True), name="website")
    return app


class InventoryWebsite(StaticFiles):
    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        if isinstance(response, StarletteResponse):
            response.headers["Cache-Control"] = "no-cache"
        return response


def main():
    import uvicorn
    settings = Settings.from_env()
    app = create_app(settings)
    if settings.host == "127.0.0.1" and settings.port == 8080:
        directory = Path.home() / ".schwalbe-toolkit"
        directory.mkdir(mode=0o700, exist_ok=True)
        web_file = directory / "inventory-web.key"
        if not web_file.exists():
            web_file.touch(mode=0o600, exist_ok=False)
            web_file.write_text(secrets.token_hex(32), encoding="ascii")
        web_key = web_file.read_text(encoding="ascii").strip()
        if len(web_key) == 64:
            app.state.web_key = web_key
        key_file = directory / "inventory.key"
        if not key_file.exists():
            key_file.touch(mode=0o600, exist_ok=False)
            key_file.write_text(secrets.token_hex(32), encoding="ascii")
        key = key_file.read_text(encoding="ascii").strip()
        if len(key) == 64:
            app.state.desktop_key = key
    uvicorn.run(app, host=settings.host, port=settings.port, log_level="info")
