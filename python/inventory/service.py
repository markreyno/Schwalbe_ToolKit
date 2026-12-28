from datetime import datetime, timezone
from io import BytesIO
from uuid import uuid4

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError

from inventory.domain import (
    AREAS, PART_RE, areas_payload, body_hash, clean_area, clean_barcode, clean_idempotency_key,
    clean_pallet_key, clean_part, clean_text, clean_username, dedupe_key, distinct_pair,
    dump_json, integrity_kind, load_json, map_headers, member_name, normalize_team,
    parse_qty, same_pair, summarize_parts, team_key,
)
from sqlalchemy.orm import selectinload

from inventory.errors import ApiError
from inventory.models import (
    AuditEvent, BayScan, CountEntry, CountFolder, CountList, CountListItem, CountSession, Location, LooseStock,
    Pallet, Product, ProductBarcode, RecountRequest, SubmissionReceipt, User,
)
from inventory.security import hash_password, verify_password


def now():
    return datetime.now(timezone.utc)


def iso(value):
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def record_audit(db, actor, action, entity_type, entity_id, summary, before=None, after=None):
    db.add(AuditEvent(
        created_at=now(),
        actor_id=actor.id,
        actor_name=actor.display_name,
        role=actor.role,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id),
        summary=summary[:500],
        before_json=dump_json(before),
        after_json=dump_json(after),
    ))


def user_payload(user):
    return {
        "id": user.id,
        "username": user.username,
        "display_name": user.display_name,
        "role": user.role,
        "active": user.active,
        "created_at": iso(user.created_at),
    }


def seed_admin(session_factory, settings):
    username = clean_username(settings.admin_username)
    db = session_factory()
    try:
        if db.scalar(select(func.count()).select_from(User)):
            return
        db.add(User(
            id=str(uuid4()),
            username=username,
            display_name="Administrator",
            password_hash=hash_password(settings.admin_password, settings.iterations),
            role="admin",
            active=True,
            created_at=now(),
        ))
        db.commit()
    except IntegrityError:
        db.rollback()
    finally:
        db.close()


def authenticate(db, username, password, settings):
    cleaned = " ".join(str(username or "").strip().split()).lower()
    user = db.scalar(select(User).where(func.lower(User.username) == cleaned))
    if user is None or not user.active or not verify_password(password or "", user.password_hash):
        raise ApiError(401, "Username or password is incorrect.")
    return user


def ensure_hub_user(db, email, role, settings, display_name=""):
    """Link a website hub account to an inventory user (dev / local hub SSO)."""
    if role not in {"admin", "employee"}:
        raise ApiError(422, "Role must be administrator or employee.")
    if not isinstance(email, str) or "@" not in email or len(email) > 254:
        raise ApiError(422, "Enter a valid email address.")
    local = email.split("@", 1)[0].strip().lower()
    username = "".join(ch for ch in local if ch.isalnum() or ch in "._-")
    if len(username) < 3:
        username = (username + "user")[:40]
    username = username[:40]
    user = db.scalar(select(User).where(func.lower(User.username) == username))
    if user is not None:
        if not user.active:
            raise ApiError(403, "This inventory account is inactive.")
        return user
    display = clean_text(display_name, "a display name", 80) or username
    user = User(
        id=str(uuid4()),
        username=username,
        display_name=display,
        password_hash=hash_password(str(uuid4()) + settings.secret, settings.iterations),
        role=role,
        active=True,
        created_at=now(),
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        user = db.scalar(select(User).where(func.lower(User.username) == username))
        if user is None or not user.active:
            raise ApiError(409, "Could not link that website account.")
        return user
    record_audit(
        db,
        user,
        "user.hub_link",
        "user",
        user.id,
        "Linked website account {} as {}.".format(email, role),
        after=user_payload(user),
    )
    # Fail before sending a successful browser response if the link cannot be logged.
    db.flush()
    return user


def active_admin_count(db, excluding=None):
    stmt = select(func.count()).select_from(User).where(User.role == "admin", User.active.is_(True))
    if excluding:
        stmt = stmt.where(User.id != excluding)
    return db.scalar(stmt) or 0


def create_user(db, actor, username, password, role, display_name):
    if role not in {"admin", "employee"}:
        raise ApiError(422, "Role must be administrator or employee.")
    if not isinstance(password, str) or len(password) < 8 or len(password) > 200:
        raise ApiError(422, "Passwords must be 8 to 200 characters.")
    username = clean_username(username)
    display = clean_text(display_name, "a display name", 80) or username
    user = User(
        id=str(uuid4()), username=username, display_name=display,
        password_hash=hash_password(password, db.info["iterations"]),
        role=role, active=True, created_at=now(),
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        if integrity_kind(exc) == "username":
            raise ApiError(409, "That username is already in use.")
        raise ApiError(409, "Could not create that user.")
    record_audit(db, actor, "user.create", "user", user.id, "Created {} account {}.".format(role, username), after=user_payload(user))
    return user_payload(user)


def update_user(db, actor, user_id, fields):
    user = db.get(User, user_id)
    if user is None:
        raise ApiError(404, "User not found.")
    before = user_payload(user)
    if user.id == actor.id and fields.get("role") not in (None, user.role):
        raise ApiError(400, "Ask another administrator to change your role.")
    if user.id == actor.id and fields.get("active") is False:
        raise ApiError(400, "You cannot deactivate your own account.")
    if "display_name" in fields and fields["display_name"] is not None:
        user.display_name = clean_text(fields["display_name"], "a display name", 80, required=True)
    if "password" in fields and fields["password"]:
        password = fields["password"]
        if not isinstance(password, str) or len(password) < 8 or len(password) > 200:
            raise ApiError(422, "Passwords must be 8 to 200 characters.")
        user.password_hash = hash_password(password, db.info["iterations"])
    if "role" in fields and fields["role"] is not None:
        if fields["role"] not in {"admin", "employee"}:
            raise ApiError(422, "Role must be administrator or employee.")
        user.role = fields["role"]
    if "active" in fields and fields["active"] is not None:
        user.active = bool(fields["active"])
    if user.role != "admin" or not user.active:
        if active_admin_count(db) < 1:
            raise ApiError(400, "Keep at least one active administrator.")
    record_audit(db, actor, "user.update", "user", user.id, "Updated account {}.".format(user.username), before=before, after=user_payload(user))
    return user_payload(user)


def list_users(db):
    users = db.scalars(select(User).order_by(User.username)).all()
    return [user_payload(user) for user in users]


def find_product(db, part_number):
    part = clean_part(part_number)
    exact = db.get(Product, part)
    if exact:
        return exact
    return db.scalar(select(Product).where(func.lower(Product.part_number) == part.casefold()))


def barcode_payload(label):
    return {"barcode": label.barcode, "part_number": label.part_number,
            "product_name": label.product_name, "pieces": label.pieces}


def product_payload(product, include_expected):
    payload = {
        "part_number": product.part_number,
        "description": product.description,
        "product_name": product.product_name,
        "barcodes": [barcode_payload(label) for label in product.barcodes],
        "product_family": product.product_family,
        "product_type": product.product_type,
        "updated_at": iso(product.updated_at),
    }
    if include_expected:
        payload["expected_qty"] = product.expected_qty
    return payload


def search_products(db, actor, query, family, product_type, limit, offset):
    stmt = select(Product).options(selectinload(Product.barcodes))
    count_stmt = select(func.count()).select_from(Product)
    if query:
        like = "%{}%".format(query.strip().lower())
        condition = (func.lower(Product.part_number).like(like) | func.lower(Product.description).like(like)
                     | func.lower(Product.product_name).like(like)
                     | Product.barcodes.any(func.lower(ProductBarcode.barcode).like(like)))
        stmt = stmt.where(condition)
        count_stmt = count_stmt.where(condition)
    if family:
        stmt = stmt.where(func.lower(Product.product_family) == family.strip().lower())
        count_stmt = count_stmt.where(func.lower(Product.product_family) == family.strip().lower())
    if product_type:
        stmt = stmt.where(func.lower(Product.product_type) == product_type.strip().lower())
        count_stmt = count_stmt.where(func.lower(Product.product_type) == product_type.strip().lower())
    total = db.scalar(count_stmt) or 0
    items = db.scalars(stmt.order_by(Product.part_number).limit(limit).offset(offset)).all()
    include_expected = actor.role == "admin"
    return {"items": [product_payload(item, include_expected) for item in items], "total": total}


def product_facets(db, family):
    families = [row for row in db.scalars(select(Product.product_family).where(Product.product_family != "").distinct().order_by(Product.product_family)).all()]
    type_stmt = select(Product.product_type).where(Product.product_type != "")
    if family:
        type_stmt = type_stmt.where(func.lower(Product.product_family) == family.strip().lower())
    types = [row for row in db.scalars(type_stmt.distinct().order_by(Product.product_type)).all()]
    return {"families": families, "types": types}


def _apply_product(product, description, family, product_type, expected_qty):
    product.description = description
    product.product_family = family
    product.product_type = product_type
    product.expected_qty = expected_qty
    product.updated_at = now()


def set_product_name(product, name):
    product.product_name = name
    for barcode in product.barcodes:
        barcode.product_name = name


def save_product(db, actor, part_number, description, family, product_type, expected_qty, creating, product_name=None):
    part = clean_part(part_number)
    description = clean_text(description or "", "a description", 400)
    family = clean_text(family or "", "a product family", 120)
    product_type = clean_text(product_type or "", "a product type", 120)
    if not isinstance(expected_qty, int) or isinstance(expected_qty, bool) or expected_qty < 0 or expected_qty > 10_000_000:
        raise ApiError(422, "Expected quantity must be a whole number from 0 to 10000000.")
    existing = find_product(db, part)
    if creating and existing is None:
        product = Product(part_number=part, description="", product_family="", product_type="", expected_qty=0, updated_at=now())
        _apply_product(product, description, family, product_type, expected_qty)
        db.add(product)
        db.flush()
        record_audit(db, actor, "product.create", "product", product.part_number, "Created product {}.".format(product.part_number), after=product_payload(product, True))
        return product_payload(product, True), True
    if existing is None:
        raise ApiError(404, "Product {} was not found. Import the AP+ report or add the product first.".format(part))
    before = product_payload(existing, True)
    name = existing.product_name if product_name is None else clean_text(product_name, "a product name", 160, required=True)
    changed = (
        existing.product_name != name or existing.description != description or existing.product_family != family
        or existing.product_type != product_type or existing.expected_qty != expected_qty
    )
    if changed:
        set_product_name(existing, name)
        _apply_product(existing, description, family, product_type, expected_qty)
        record_audit(db, actor, "product.update", "product", existing.part_number, "Updated product {}.".format(existing.part_number), before=before, after=product_payload(existing, True))
    return product_payload(existing, True), False


def _excel_text(value):
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def _cell_text(row, mapping, key):
    if key not in mapping or mapping[key] >= len(row):
        return ""
    value = row[mapping[key]]
    if value is None:
        return ""
    return _excel_text(value)


def save_barcode_pair(db, actor, single, package, name, description, part, pieces, *, create_only=False):
    single, package = clean_barcode(single), clean_barcode(package)
    if single == package:
        raise ApiError(422, "Single-unit and packaged-unit barcodes must be different.")
    if pieces < 2:
        raise ApiError(422, "A package must contain at least two pieces.")
    with db.begin_nested():
        first = save_label(db, actor, single, name, description, part, 1, create_only=create_only)
        second = save_label(db, actor, package, name, description, part, pieces, create_only=create_only)
    return "created" if "created" in (first, second) else "updated" if "updated" in (first, second) else "unchanged"


def _validate_new_barcode(db, part, barcode, pieces):
    if PART_RE.fullmatch(barcode):
        other = find_product(db, barcode)
        if other and (other.part_number.casefold() != part.casefold() or pieces != 1):
            raise ApiError(409, "Barcode conflicts with an existing part number.")
    if db.scalar(select(Location.id).where(func.lower(Location.barcode) == barcode.casefold())):
        raise ApiError(409, "Barcode already belongs to a bay.")


def update_barcodes(db, actor, product, changes):
    before = product_payload(product, True)
    current = {label.barcode: label for label in product.barcodes}
    seen = set()
    originals = set()
    for change in changes:
        code = clean_barcode(change.barcode)
        if code in seen:
            raise ApiError(422, "Use a different barcode for each packaging size.")
        seen.add(code)
        if change.original is not None:
            label = current.get(change.original)
            if not label or change.original in originals or label.pieces != change.original_pieces:
                raise ApiError(409, "The barcode has changed. Refresh this product and try again.")
            originals.add(change.original)
            if (label.pieces == 1) != (change.pieces == 1):
                raise ApiError(422, "A packaged unit must contain at least two pieces.")
        if code != change.original:
            if code in current or db.get(ProductBarcode, code):
                raise ApiError(409, f"Barcode {code} is already registered.")
            _validate_new_barcode(db, product.part_number, code, change.pieces)
    for change in changes:
        if change.original is None:
            label = ProductBarcode(part_number=product.part_number, product_name=product.product_name)
            product.barcodes.append(label)
        else:
            label = current[change.original]
        label.barcode = change.barcode.strip()
        label.pieces = change.pieces
    product.updated_at = now()
    try:
        db.flush()
    except IntegrityError as exc:
        raise ApiError(409, "A barcode is already registered. Refresh this product.") from exc
    after = product_payload(product, True)
    record_audit(db, actor, "product.barcode", "product", product.part_number,
                 f"Updated barcodes for {product.part_number}.", before=before, after=after)
    return after


def save_label(db, actor, barcode, name, description, part, pieces, *, create_only=False):
    label = db.get(ProductBarcode, barcode)
    if not label:
        _validate_new_barcode(db, part, barcode, pieces)
    if create_only and label:
        raise ApiError(409, "That barcode already exists. Use a different barcode for another pack size.")
    product = find_product(db, part)
    if label and (not product or label.part_number != product.part_number):
        raise ApiError(422, "Barcode already belongs to another part.")
    if product is None:
        product = Product(part_number=part, description=description, updated_at=now())
        db.add(product)
        db.flush()
    before = product_payload(product, True)
    if not label:
        label = ProductBarcode(barcode=barcode, part_number=product.part_number)
        product.barcodes.append(label)
        status = "created"
    elif (label.pieces, label.product_name, product.description) == (pieces, name, description or product.description):
        return "unchanged"
    else:
        status = "updated"
    label.pieces = pieces
    set_product_name(product, name)
    product.description = description or product.description
    product.updated_at = now()
    db.flush()
    action = "Added" if create_only else "Imported"
    record_audit(db, actor, "product.barcode", "product", product.part_number,
                 f"{action} {barcode} ({pieces} pieces).", before=before, after=product_payload(product, True))
    return status


def import_products(db, actor, content):
    if len(content) > 10 * 1024 * 1024:
        raise ApiError(413, "The spreadsheet is larger than 10 MB.")
    try:
        workbook = load_workbook(BytesIO(content), read_only=True, data_only=True)
    except Exception:
        raise ApiError(400, "Upload an Excel .xlsx file exported from AP+.")
    try:
        sheet = workbook.worksheets[0]
        rows = sheet.iter_rows(values_only=True)
        header = None
        mapping = None
        created = updated = unchanged = skipped = 0
        errors = []
        seen = set()
        legacy = {}
        for excel_row, row in enumerate(rows, start=1):
            if header is None:
                if row and any(cell not in (None, "") for cell in row):
                    header = row
                    mapping = map_headers(header)
                    paired = "single_barcode" in mapping or "package_barcode" in mapping
                    if paired and not {"single_barcode", "package_barcode", "product_name", "pieces"} <= mapping.keys():
                        raise ApiError(400, "Include Single Unit Barcode, Packaged Unit Barcode, Product Name and Pieces per Package.")
                    if not paired and ("barcode" in mapping or "pieces" in mapping):
                        if not {"barcode", "product_name", "pieces"} <= mapping.keys():
                            raise ApiError(400, "Include Barcode, Product Name and Pieces for each label.")
                    elif not paired and "qty" not in mapping:
                        raise ApiError(400, "Product imports require single-unit and packaged-unit barcodes.")
                continue
            if row is None or all(cell in (None, "") for cell in row):
                continue
            try:
                raw_part = row[mapping["part"]] if mapping["part"] < len(row) else None
                if raw_part is None or str(raw_part).strip() == "":
                    raise ApiError(422, "Part number is blank.")
                part = clean_part(_excel_text(raw_part))
                description = clean_text(_cell_text(row, mapping, "description"), "a description", 400)
                if "pieces" in mapping:
                    name = clean_text(_cell_text(row, mapping, "product_name"), "a product name", 160, required=True)
                    try:
                        pieces = parse_qty(_cell_text(row, mapping, "pieces"))
                        if pieces < 1:
                            raise ValueError
                    except (ValueError, OverflowError):
                        raise ApiError(422, "Pieces must be a positive whole number.")
                    if not paired:
                        code = clean_barcode(_cell_text(row, mapping, "barcode"))
                        if code in seen:
                            raise ApiError(422, "Duplicate barcode in this file.")
                        seen.add(code)
                        legacy.setdefault(part.casefold(), []).append((excel_row, code, name, description, part, pieces))
                        continue
                    single = clean_barcode(_cell_text(row, mapping, "single_barcode"))
                    package = clean_barcode(_cell_text(row, mapping, "package_barcode"))
                    if single in seen or package in seen:
                        raise ApiError(422, "Duplicate barcode in this file.")
                    status = save_barcode_pair(db, actor, single, package, name, description, part, pieces)
                    seen.update([single, package])
                    created += status == "created"
                    updated += status == "updated"
                    unchanged += status == "unchanged"
                    continue
                name = clean_text(_cell_text(row, mapping, "product_name"), "a product name", 160)
                family = clean_text(_cell_text(row, mapping, "family"), "a product family", 120)
                product_type = clean_text(_cell_text(row, mapping, "type"), "a product type", 120)
                if "qty" in mapping and mapping["qty"] < len(row):
                    try:
                        expected = parse_qty(row[mapping["qty"]], allow_blank=True)
                    except ValueError:
                        raise ApiError(422, "On-hand quantity must be a whole number.")
                else:
                    expected = None
            except ApiError as exc:
                skipped += 1
                if len(errors) < 50:
                    errors.append({"row": excel_row, "message": exc.detail})
                continue
            key = part.casefold()
            if key in seen:
                skipped += 1
                if len(errors) < 50:
                    errors.append({"row": excel_row, "message": "Duplicate part number {} in this file. The first row was kept.".format(part)})
                continue
            seen.add(key)
            existing = find_product(db, part)
            if existing is None:
                skipped += 1
                if len(errors) < 50:
                    errors.append({"row": excel_row, "message": f"Add {part} with its barcodes before importing stock."})
                continue
            description = description or existing.description
            family = family or existing.product_family
            product_type = product_type or existing.product_type
            name = name or existing.product_name
            next_qty = existing.expected_qty if expected is None else expected
            before = product_payload(existing, True)
            changed = (
                existing.product_name != name or existing.description != description or existing.product_family != family
                or existing.product_type != product_type or existing.expected_qty != next_qty
            )
            if not changed:
                unchanged += 1
                continue
            set_product_name(existing, name)
            _apply_product(existing, description, family, product_type, next_qty)
            updated += 1
            record_audit(db, actor, "product.update", "product", existing.part_number, "Imported update for {}.".format(existing.part_number), before=before, after=product_payload(existing, True))
        for labels in legacy.values():
            try:
                if not any(r[-1] == 1 for r in labels) or not any(r[-1] > 1 for r in labels):
                    raise ApiError(422, "Include both single-unit and packaged-unit barcodes for this part.")
                with db.begin_nested():
                    statuses = [save_label(db, actor, code, name, description, part, pieces)
                                for _, code, name, description, part, pieces in labels]
                created += statuses.count("created")
                updated += statuses.count("updated")
                unchanged += statuses.count("unchanged")
            except ApiError as exc:
                skipped += len(labels)
                for label in labels:
                    if len(errors) < 50:
                        errors.append({"row": label[0], "message": exc.detail})
        if header is None:
            raise ApiError(400, "The spreadsheet is empty.")
    finally:
        workbook.close()
    summary = {"created": created, "updated": updated, "unchanged": unchanged, "skipped": skipped, "errors": errors}
    record_audit(db, actor, "product.import", "import", "ap-plus", "Imported an AP+ inventory report.", after=summary)
    return summary


def numeric_bay(code):
    return code.isascii() and code.isdigit() and len(code) <= 4


def find_location(db, barcode, area=None):
    query = select(Location).where(func.lower(Location.barcode) == barcode.casefold())
    if area and numeric_bay(barcode):
        query = query.where(Location.area == area)
    matches = db.scalars(query.limit(2)).all()
    if len(matches) > 1:
        raise ApiError(422, "This bay number exists in multiple areas. Select the warehouse area first.")
    return matches[0] if matches else None


def _product_map(db, part_numbers):
    if not part_numbers:
        return {}
    products = db.scalars(select(Product).where(Product.part_number.in_(part_numbers))).all()
    return {product.part_number: product for product in products}


def location_payload(db, location, created=False, warning=None):
    spec = AREAS[location.area]
    pallets = db.scalars(select(Pallet).where(Pallet.location_id == location.id).order_by(Pallet.created_at, Pallet.id)).all()
    loose_rows = db.scalars(select(LooseStock).where(LooseStock.location_id == location.id).order_by(LooseStock.part_number)).all()
    parts = _product_map(db, {row.part_number for row in pallets} | {row.part_number for row in loose_rows})
    payload = {
        "id": location.id,
        "barcode": location.barcode,
        "area": location.area,
        "area_label": spec["label"],
        "kind": location.kind,
        "storage": spec["storage"],
        "created": created,
        "created_at": iso(location.created_at),
        "pallets": [{
            "id": pallet.id,
            "part_number": pallet.part_number,
            "description": parts[pallet.part_number].description if pallet.part_number in parts else "",
            "quantity": pallet.quantity,
            "slot_label": pallet.slot_label,
        } for pallet in pallets],
        "loose": [{
            "id": row.id,
            "part_number": row.part_number,
            "description": parts[row.part_number].description if row.part_number in parts else "",
            "quantity": row.quantity,
        } for row in loose_rows],
    }
    if warning:
        payload["warning"] = warning
    return payload


def scan_location(db, actor, barcode, area):
    barcode = clean_barcode(barcode)
    area = clean_area(area, required=False)
    location = find_location(db, barcode, area)
    if location:
        warning = None
        if area and area != location.area:
            warning = "This barcode is already registered in {}.".format(AREAS[location.area]["label"])
        return location_payload(db, location, created=False, warning=warning)
    if area is None:
        raise ApiError(422, "This barcode is not registered. Choose the warehouse area and scan it again to register the location.")
    spec = AREAS[area]
    location = Location(id=str(uuid4()), barcode=barcode, area=area, kind=spec["kind"], created_by=actor.id, created_at=now())
    try:
        with db.begin_nested():
            db.add(location)
            db.flush()
    except IntegrityError as exc:
        if integrity_kind(exc) != "barcode":
            raise ApiError(409, "Could not register that barcode. Scan it again.")
        location = find_location(db, barcode, area)
        if location is None:
            raise ApiError(409, "Could not register that barcode. Scan it again.")
        return location_payload(db, location, created=False)
    record_audit(db, actor, "location.register", "location", location.id, "Registered {} {} {}.".format(spec["label"], spec["kind"], barcode), after={"barcode": barcode, "area": area, "kind": spec["kind"]})
    return location_payload(db, location, created=True)


def list_locations(db, area):
    area = clean_area(area, required=False)
    stmt = select(Location).order_by(Location.area, Location.barcode)
    if area:
        stmt = stmt.where(Location.area == area)
    locations = db.scalars(stmt).all()
    return [location_payload(db, location) for location in locations]


def get_location(db, location_id):
    location = db.get(Location, location_id)
    if location is None:
        raise ApiError(404, "Location not found.")
    return location_payload(db, location)


def _require_location(db, location_id, storage):
    location = db.get(Location, location_id)
    if location is None:
        raise ApiError(404, "Location not found.")
    spec = AREAS[location.area]
    if storage and spec["storage"] != storage:
        if storage == "pallet":
            raise ApiError(422, "{} holds loose open-stock quantities. Scan a bulk-storage rack to record pallets.".format(spec["label"]))
        raise ApiError(422, "{} holds pallets. Scan an open-stock shelf to record loose quantities.".format(spec["label"]))
    return location


def add_pallet(db, actor, location_id, part_number, quantity, slot_label):
    location = _require_location(db, location_id, "pallet")
    product = find_product(db, part_number)
    if product is None:
        raise ApiError(404, "Import or create this part before putting it on a rack.")
    if not isinstance(quantity, int) or isinstance(quantity, bool) or quantity < 1 or quantity > 1_000_000:
        raise ApiError(422, "Pallet quantity must be a whole number from 1 to 1000000.")
    slot = clean_text(slot_label or "", "a pallet label", 40)
    pallet = Pallet(id=str(uuid4()), location_id=location.id, part_number=product.part_number, quantity=quantity, slot_label=slot, created_at=now(), updated_at=now())
    db.add(pallet)
    db.flush()
    record_audit(db, actor, "pallet.create", "pallet", pallet.id, "Added pallet of {} on {}.".format(product.part_number, location.barcode), after={"part_number": product.part_number, "quantity": quantity, "slot_label": slot, "barcode": location.barcode})
    return location_payload(db, location)


def update_pallet(db, actor, pallet_id, quantity, slot_label):
    pallet = db.get(Pallet, pallet_id)
    if pallet is None:
        raise ApiError(404, "Pallet not found.")
    if not isinstance(quantity, int) or isinstance(quantity, bool) or quantity < 1 or quantity > 1_000_000:
        raise ApiError(422, "Pallet quantity must be a whole number from 1 to 1000000.")
    slot = clean_text(slot_label or "", "a pallet label", 40)
    before = {"quantity": pallet.quantity, "slot_label": pallet.slot_label, "part_number": pallet.part_number}
    pallet.quantity = quantity
    pallet.slot_label = slot
    pallet.updated_at = now()
    location = db.get(Location, pallet.location_id)
    record_audit(db, actor, "pallet.update", "pallet", pallet.id, "Updated pallet of {} on {}.".format(pallet.part_number, location.barcode if location else "a rack"), before=before, after={"quantity": quantity, "slot_label": slot, "part_number": pallet.part_number})
    return location_payload(db, location)


def delete_pallet(db, actor, pallet_id):
    pallet = db.get(Pallet, pallet_id)
    if pallet is None:
        raise ApiError(404, "Pallet not found.")
    location = db.get(Location, pallet.location_id)
    before = {"part_number": pallet.part_number, "quantity": pallet.quantity, "slot_label": pallet.slot_label, "barcode": location.barcode if location else ""}
    db.delete(pallet)
    record_audit(db, actor, "pallet.delete", "pallet", pallet_id, "Removed pallet of {} from {}.".format(before["part_number"], before["barcode"]), before=before)
    return location_payload(db, location)


def upsert_loose(db, actor, location_id, part_number, quantity, _retry=False):
    location = _require_location(db, location_id, "loose")
    product = find_product(db, part_number)
    if product is None:
        raise ApiError(404, "Import or create this part before putting it on a shelf.")
    if not isinstance(quantity, int) or isinstance(quantity, bool) or quantity < 0 or quantity > 1_000_000:
        raise ApiError(422, "Loose quantity must be a whole number from 0 to 1000000.")
    row = db.scalar(select(LooseStock).where(LooseStock.location_id == location.id, LooseStock.part_number == product.part_number))
    if quantity == 0:
        if row is not None:
            before = {"part_number": row.part_number, "quantity": row.quantity, "barcode": location.barcode}
            db.delete(row)
            record_audit(db, actor, "loose.delete", "loose", row.id, "Removed loose {} from {}.".format(product.part_number, location.barcode), before=before)
        return location_payload(db, location)
    if row is None:
        row = LooseStock(id=str(uuid4()), location_id=location.id, part_number=product.part_number, quantity=quantity, updated_at=now())
        db.add(row)
        try:
            db.flush()
        except IntegrityError as exc:
            db.rollback()
            if integrity_kind(exc) != "loose" or _retry:
                raise ApiError(409, "Could not save that loose quantity. Try again.")
            return upsert_loose(db, actor, location_id, product.part_number, quantity, _retry=True)
        record_audit(db, actor, "loose.create", "loose", row.id, "Added loose {} on {}.".format(product.part_number, location.barcode), after={"part_number": product.part_number, "quantity": quantity, "barcode": location.barcode})
    else:
        before = {"quantity": row.quantity, "part_number": row.part_number}
        row.quantity = quantity
        row.updated_at = now()
        record_audit(db, actor, "loose.update", "loose", row.id, "Updated loose {} on {}.".format(product.part_number, location.barcode), before=before, after={"quantity": quantity, "part_number": row.part_number})
    return location_payload(db, location)


def delete_loose(db, actor, location_id, part_number):
    return upsert_loose(db, actor, location_id, part_number, 0)


def _items_for(db, list_id):
    return db.scalars(select(CountListItem).where(CountListItem.count_list_id == list_id).order_by(CountListItem.part_number)).all()


def _load_count_context(db, count_list):
    items = _items_for(db, count_list.id)
    entries = db.scalars(select(CountEntry).where(CountEntry.count_list_id == count_list.id)).all()
    location_ids = {entry.location_id for entry in entries if entry.location_id}
    locations = db.scalars(select(Location).where(Location.id.in_(location_ids))).all() if location_ids else []
    sessions = db.scalars(select(CountSession).where(CountSession.count_list_id == count_list.id)).all()
    return items, entries, {location.id: location for location in locations}, {session.id: session for session in sessions}


def _visible_item(item, show_expected):
    payload = {
        "part_number": item["part_number"],
        "description": item["description"],
        "product_family": item["product_family"],
        "product_type": item["product_type"],
        "counted": item["counted"],
        "actual_qty": item["actual_qty"],
        "locations": item["locations"],
        "teams": item["teams"],
        "locked": bool(item.get("locked")),
    }
    if show_expected:
        payload["expected_qty"] = item["expected_qty"]
        payload["variance"] = item["variance"]
        payload["can_lock"] = bool(item["counted"] and item["actual_qty"] == item["expected_qty"] and not item.get("locked"))
    return payload


def show_expected_for(actor, count_list):
    return actor.role == "admin" or not count_list.hide_expected


def _scan_histories(db, actor, count_list):
    histories = {}
    scans = db.execute(select(BayScan, CountEntry.part_number, Location.barcode, Location.area, User.display_name)
        .join(CountEntry, BayScan.entry_id == CountEntry.id)
        .join(Location, CountEntry.location_id == Location.id)
        .outerjoin(User, BayScan.user_id == User.id)
        .where(CountEntry.count_list_id == count_list.id, CountEntry.status == "submitted")
        .order_by(BayScan.scanned_at, BayScan.id))
    for scan, part, bay, area, name in scans:
        histories.setdefault(part, []).append({
            **({"counter_name": name or "Former employee"} if actor.role == "admin" else {}),
            "id": scan.id, "code": scan.code, "bay": bay, "area": AREAS[area]["label"],
            "pieces": scan.pieces, "packages": scan.packages, "version": scan.version,
            "scanned_at": iso(scan.scanned_at), "editable": scan.user_id == actor.id and count_list.status == "open",
        })
    return histories


def progress_payload(db, actor, count_list):
    items, entries, locations, sessions = _load_count_context(db, count_list)
    summarized, totals = summarize_parts(items, entries, locations, sessions)
    locked = {item.part_number: item for item in items if item.locked}
    names = {}
    if locked and actor.role == "admin":
        ids = {item.locked_by for item in locked.values() if item.locked_by}
        names = {user.id: user.display_name for user in db.scalars(select(User).where(User.id.in_(ids)))}
    show_expected = show_expected_for(actor, count_list)
    visible = [_visible_item(item, show_expected) for item in summarized]
    parts = [item["part_number"] for item in visible]
    products = db.scalars(select(Product).options(selectinload(Product.barcodes)).where(Product.part_number.in_(parts)))
    catalog = {p.part_number: p for p in products}
    for item in visible:
        product = catalog.get(item["part_number"])
        if product:
            item["product_name"] = product.product_name
            item["barcodes"] = [barcode_payload(label) for label in product.barcodes]
    histories = _scan_histories(db, actor, count_list)
    for row in visible:
        row["scans"] = histories.get(row["part_number"], [])
        match = locked.get(row["part_number"])
        if match:
            row["locked_at"] = iso(match.locked_at)
            row["can_unlock"] = _can_unlock(actor, count_list, match)
            if actor.role == "admin":
                row["locked_by_name"] = names.get(match.locked_by)
    if not show_expected:
        totals = {"parts": totals["parts"], "counted": totals["counted"], "uncounted": totals["uncounted"]}
    recounts = db.scalars(select(RecountRequest).where(RecountRequest.count_list_id == count_list.id).order_by(RecountRequest.created_at.desc())).all()
    return {
        "id": count_list.id,
        "name": count_list.name,
        "status": count_list.status,
        "folder_id": count_list.folder_id,
        "hide_expected": count_list.hide_expected,
        "show_expected": show_expected,
        "created_at": iso(count_list.created_at),
        "opened_at": iso(count_list.opened_at),
        "reviewed_at": iso(count_list.reviewed_at),
        "approved_at": iso(count_list.approved_at),
        "totals": totals,
        "items": visible,
        "sessions": [{
            "id": session.id,
            "team_name": session.team_name,
            "member_one": session.member_one,
            "member_two": session.member_two,
            "created_at": iso(session.created_at),
        } for session in sessions.values()],
        "recounts": [{
            "id": recount.id,
            "part_numbers": load_json(recount.part_numbers, []),
            "reason": recount.reason,
            "voided_entries": recount.voided_entries,
            "created_at": iso(recount.created_at),
        } for recount in recounts] if actor.role == "admin" else [],
    }


def _require_list(db, list_id):
    count_list = db.get(CountList, list_id)
    if count_list is None:
        raise ApiError(404, "Count list not found.")
    return count_list


def _lock_list(db, list_id):
    stmt = select(CountList).where(CountList.id == list_id)
    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update()
    count_list = db.scalar(stmt)
    if count_list is None:
        raise ApiError(404, "Count list not found.")
    return count_list


def _employee_can_read(actor, count_list):
    if actor.role != "admin" and count_list.status != "open":
        raise ApiError(403, "This count list is not open for counting.")


def count_folders(db):
    return [{"id": folder.id, "name": folder.name}
            for folder in db.scalars(select(CountFolder).order_by(CountFolder.name_key))]


def create_folder(db, actor, name):
    name = clean_text(name, "folder name", 80, required=True)
    if name.casefold() in {"all folders", "unfiled"}:
        raise ApiError(422, "Choose a different folder name.")
    folder = CountFolder(id=str(uuid4()), name=name, name_key=name.casefold())
    try:
        with db.begin_nested():
            db.add(folder)
            db.flush()
    except IntegrityError as exc:
        raise ApiError(409, "A folder with this name already exists.") from exc
    record_audit(db, actor, "folder.create", "count_folder", folder.id, f"Created folder {name}.")
    return {"id": folder.id, "name": name}


def _check_folder(db, folder_id):
    if folder_id is not None and not db.get(CountFolder, folder_id):
        raise ApiError(404, "Count folder not found.")
    return folder_id


def move_list(db, actor, list_id, folder_id):
    count_list = _lock_list(db, list_id)
    previous = count_list.folder_id
    count_list.folder_id = _check_folder(db, folder_id)
    record_audit(db, actor, "count_list.move", "count_list", list_id, f"Moved {count_list.name}.",
                 before={"folder_id": previous}, after={"folder_id": folder_id})
    db.flush()
    return {"folder_id": folder_id}


def master_count(db, folder):
    # Aggregate bays before joining to list items so each expected quantity occurs once.
    totals = (select(CountEntry.count_list_id, CountEntry.part_number,
                     func.sum(CountEntry.quantity).label("actual"))
              .where(CountEntry.status == "submitted")
              .group_by(CountEntry.count_list_id, CountEntry.part_number).subquery())
    query = (select(CountListItem, CountList, Product.product_name, CountFolder.name, totals.c.actual)
             .select_from(CountListItem)
             .join(CountList, CountList.id == CountListItem.count_list_id)
             .outerjoin(CountFolder, CountFolder.id == CountList.folder_id)
             .outerjoin(Product, Product.part_number == CountListItem.part_number)
             .outerjoin(totals, (totals.c.count_list_id == CountList.id) &
                        (totals.c.part_number == CountListItem.part_number))
             .order_by(CountListItem.part_number, CountList.created_at.desc()))
    if folder != "all":
        folder_id = None if folder == "unfiled" else _check_folder(db, folder)
        query = query.where(CountList.folder_id == folder_id)
    parts = {}
    for item, count_list, product, folder_name, actual in db.execute(query):
        row = parts.setdefault(item.part_number, {
            "part_number": item.part_number, "product_name": product or "", "description": item.description,
            "expected_qty": 0, "actual_qty": 0, "counted": 0, "sources": [],
        })
        row["expected_qty"] += item.expected_qty
        row["actual_qty"] += actual or 0
        row["counted"] += int(actual is not None)
        row["sources"].append({"id": count_list.id, "name": count_list.name, "status": count_list.status,
                               "folder": folder_name or "Unfiled", "expected_qty": item.expected_qty,
                               "actual_qty": actual})
    for row in parts.values():
        row["barcodes"] = []
    if parts:
        for label in db.scalars(select(ProductBarcode).where(ProductBarcode.part_number.in_(parts))
                                .order_by(ProductBarcode.barcode)):
            parts[label.part_number]["barcodes"].append(barcode_payload(label))
    return list(parts.values())


def list_count_lists(db, actor, scope):
    stmt = select(CountList).order_by(CountList.created_at.desc())
    if actor.role != "admin" or scope == "available":
        if actor.role != "admin" and scope not in {"available", None, ""}:
            raise ApiError(403, "Administrator permission is required.")
        stmt = stmt.where(CountList.status == "open")
    elif scope not in {"all", None, ""}:
        raise ApiError(422, "Scope must be available or all.")
    lists = db.scalars(stmt).all()
    if not lists:
        return []
    folders = {folder.id: folder.name for folder in db.scalars(
        select(CountFolder).where(CountFolder.id.in_({row.folder_id for row in lists if row.folder_id})))}
    ids = [count_list.id for count_list in lists]
    item_rows = db.execute(select(CountListItem.count_list_id, func.count()).where(CountListItem.count_list_id.in_(ids)).group_by(CountListItem.count_list_id)).all()
    counted_rows = db.execute(
        select(CountEntry.count_list_id, func.count(func.distinct(CountEntry.part_number)))
        .where(CountEntry.count_list_id.in_(ids), CountEntry.status == "submitted")
        .group_by(CountEntry.count_list_id)
    ).all()
    part_counts = {row[0]: row[1] for row in item_rows}
    counted_counts = {row[0]: row[1] for row in counted_rows}
    names = {user.id: user.display_name for user in db.scalars(select(User).where(User.id.in_({count_list.created_by for count_list in lists}))).all()}
    return [{
        "id": count_list.id,
        "name": count_list.name,
        "status": count_list.status,
        "hide_expected": count_list.hide_expected if actor.role == "admin" else count_list.hide_expected,
        "folder_id": count_list.folder_id,
        "folder_name": folders.get(count_list.folder_id, "Unfiled"),
        "part_count": part_counts.get(count_list.id, 0),
        "counted_count": counted_counts.get(count_list.id, 0),
        "created_at": iso(count_list.created_at),
        "created_by_name": names.get(count_list.created_by, "Unknown"),
    } for count_list in lists]


def get_count_list(db, actor, list_id):
    count_list = _require_list(db, list_id)
    _employee_can_read(actor, count_list)
    result = progress_payload(db, actor, count_list)
    result["counter_id"] = actor.id
    return result


def create_count_list(db, actor, name, hide_expected, part_numbers, family, product_type, folder_id=None):
    name = clean_text(name, "a count list name", 120, required=True)
    family = clean_text(family or "", "a product family", 120)
    product_type = clean_text(product_type or "", "a product type", 120)
    selected = []
    missing = []
    for raw in part_numbers or []:
        product = find_product(db, raw)
        if product is None:
            missing.append(str(raw).strip())
        elif product.part_number not in selected:
            selected.append(product.part_number)
    if missing:
        raise ApiError(400, "These part numbers are not in the product records: {}. Import the AP+ report or add the products first.".format(", ".join(missing[:20])))
    matched = []
    if family or product_type:
        stmt = select(Product)
        if family:
            stmt = stmt.where(func.lower(Product.product_family) == family.lower())
        if product_type:
            stmt = stmt.where(func.lower(Product.product_type) == product_type.lower())
        matched = db.scalars(stmt.order_by(Product.part_number)).all()
    if not selected and not matched:
        raise ApiError(400, "Select part numbers or filter by product family and product type.")
    products = {product.part_number: product for product in matched}
    for part in selected:
        if part not in products:
            products[part] = db.get(Product, part)
    ordered = sorted(products.values(), key=lambda product: product.part_number.lower())
    if len(ordered) > 5000:
        raise ApiError(400, "This selection has {} products. A count list can hold 5000. Narrow the family, type, or part list.".format(len(ordered)))
    count_list = CountList(
        id=str(uuid4()), name=name, folder_id=_check_folder(db, folder_id), status="draft", hide_expected=bool(hide_expected),
        created_by=actor.id, created_at=now(),
    )
    db.add(count_list)
    db.flush()
    for product in ordered:
        db.add(CountListItem(
            id=str(uuid4()), count_list_id=count_list.id, part_number=product.part_number,
            description=product.description, product_family=product.product_family,
            product_type=product.product_type, expected_qty=product.expected_qty,
        ))
    record_audit(db, actor, "count_list.create", "count_list", count_list.id, "Created count list {} with {} parts.".format(name, len(ordered)), after={"name": name, "hide_expected": bool(hide_expected), "parts": len(ordered), "family": family, "product_type": product_type})
    return progress_payload(db, actor, count_list)


def _clear_item_lock(item):
    item.locked = False
    item.locked_at = None
    item.locked_by = None


def _list_item(db, count_list, part_number):
    part = clean_part(part_number)
    item = db.scalar(select(CountListItem).where(
        CountListItem.count_list_id == count_list.id,
        func.lower(CountListItem.part_number) == part.casefold(),
    ))
    if item is None:
        raise ApiError(404, "{} is not on this count list.".format(part))
    return item


def _expected_qty(value):
    if not isinstance(value, int) or isinstance(value, bool) or value < 0 or value > 10_000_000:
        raise ApiError(422, "Expected quantity must be a whole number from 0 to 10000000.")
    return value


def _summarized_part(db, count_list, part_number):
    items, entries, locations, sessions = _load_count_context(db, count_list)
    summarized, _totals = summarize_parts(items, entries, locations, sessions)
    for row in summarized:
        if row["part_number"] == part_number:
            return row
    raise ApiError(404, "{} is not on this count list.".format(part_number))


def lock_count_item(db, actor, list_id, part_number):
    count_list = _lock_list(db, list_id)
    _employee_can_read(actor, count_list)
    if actor.role != "admin" and count_list.hide_expected:
        raise ApiError(403, "Expected quantities are hidden on this list, so a SKU cannot be locked from the count screen.")
    if count_list.status not in {"open", "review"}:
        raise ApiError(400, "Open the count list before locking a SKU.")
    item = _list_item(db, count_list, part_number)
    if item.locked:
        return progress_payload(db, actor, count_list)
    row = _summarized_part(db, count_list, item.part_number)
    if not row["counted"]:
        raise ApiError(400, "Count {} before locking it.".format(item.part_number))
    if row["actual_qty"] != item.expected_qty:
        raise ApiError(400, "Lock {} only when the counted quantity matches the expected quantity.".format(item.part_number))
    item.locked = True
    item.locked_at = now()
    item.locked_by = actor.id
    record_audit(db, actor, "count_list.lock", "count_list", count_list.id, "Locked {} on {} at expected quantity {}.".format(item.part_number, count_list.name, item.expected_qty), after={"part_number": item.part_number, "expected_qty": item.expected_qty, "actual_qty": row["actual_qty"]})
    return progress_payload(db, actor, count_list)


def _can_unlock(actor, count_list, item):
    if actor.role == "admin":
        return count_list.status != "approved"
    return count_list.status == "open" and item.locked_by == actor.id


def unlock_count_item(db, actor, list_id, part_number):
    count_list = _lock_list(db, list_id)
    _employee_can_read(actor, count_list)
    if count_list.status == "approved":
        raise ApiError(400, "This count list is approved and cannot be changed.")
    item = _list_item(db, count_list, part_number)
    if not _can_unlock(actor, count_list, item):
        raise ApiError(403, "You can only unlock parts you locked yourself.")
    if item.locked:
        before = {"part_number": item.part_number, "expected_qty": item.expected_qty,
                  "locked_at": iso(item.locked_at), "locked_by": item.locked_by}
        _clear_item_lock(item)
        record_audit(db, actor, "count_list.unlock", "count_list", count_list.id,
                     "Unlocked {} on {}.".format(item.part_number, count_list.name), before=before)
    return progress_payload(db, actor, count_list)


def set_list_expected(db, actor, list_id, part_number, expected_qty):
    count_list = _lock_list(db, list_id)
    if count_list.status == "approved":
        raise ApiError(400, "This count list is approved and its expected quantities cannot be changed.")
    expected_qty = _expected_qty(expected_qty)
    item = _list_item(db, count_list, part_number)
    if item.locked:
        raise ApiError(400, "{} is locked because the count already matched. Unlock it before changing the expected quantity.".format(item.part_number))
    if item.expected_qty != expected_qty:
        before = item.expected_qty
        item.expected_qty = expected_qty
        record_audit(db, actor, "count_list.expected", "count_list", count_list.id, "Updated expected quantity for {} on {}.".format(item.part_number, count_list.name), before={"expected_qty": before}, after={"expected_qty": expected_qty})
    return progress_payload(db, actor, count_list)


def import_list_expected(db, actor, list_id, content):
    count_list = _lock_list(db, list_id)
    if count_list.status == "approved":
        raise ApiError(400, "This count list is approved and its expected quantities cannot be changed.")
    if len(content) > 10 * 1024 * 1024:
        raise ApiError(413, "The spreadsheet is larger than 10 MB.")
    try:
        workbook = load_workbook(BytesIO(content), read_only=True, data_only=True)
    except Exception:
        raise ApiError(400, "Upload an Excel .xlsx file exported from AP+.")
    items = {item.part_number.casefold(): item for item in _items_for(db, count_list.id)}
    updated = unchanged = skipped = skipped_locked = 0
    errors = []
    seen = set()
    try:
        sheet = workbook.worksheets[0]
        rows = sheet.iter_rows(values_only=True)
        header = None
        mapping = None
        for excel_row, row in enumerate(rows, start=1):
            if header is None:
                if row and any(cell not in (None, "") for cell in row):
                    header = row
                    mapping = map_headers(header)
                continue
            if row is None or all(cell in (None, "") for cell in row):
                continue
            try:
                raw_part = row[mapping["part"]] if mapping["part"] < len(row) else None
                if raw_part is None or str(raw_part).strip() == "":
                    raise ApiError(422, "Part number is blank.")
                part = clean_part(_excel_text(raw_part))
                if "qty" not in mapping or mapping["qty"] >= len(row):
                    raise ApiError(422, "The spreadsheet needs an AP+ quantity column.")
                try:
                    expected = parse_qty(row[mapping["qty"]], allow_blank=True)
                except ValueError:
                    raise ApiError(422, "On-hand quantity must be a whole number.")
            except ApiError as exc:
                skipped += 1
                if len(errors) < 50:
                    errors.append({"row": excel_row, "message": exc.detail})
                continue
            key = part.casefold()
            if key in seen:
                skipped += 1
                if len(errors) < 50:
                    errors.append({"row": excel_row, "message": "Duplicate part number {} in this file. The first row was kept.".format(part)})
                continue
            seen.add(key)
            item = items.get(key)
            if item is None:
                skipped += 1
                continue
            if item.locked:
                skipped_locked += 1
                continue
            next_qty = 0 if expected is None else expected
            if item.expected_qty == next_qty:
                unchanged += 1
                continue
            item.expected_qty = next_qty
            updated += 1
        if header is None:
            raise ApiError(400, "The spreadsheet is empty.")
    finally:
        workbook.close()
    summary = {"updated": updated, "unchanged": unchanged, "skipped": skipped, "skipped_locked": skipped_locked, "errors": errors}
    record_audit(db, actor, "count_list.expected_import", "count_list", count_list.id, "Updated expected quantities on {} from an AP+ spreadsheet.".format(count_list.name), after=summary)
    payload = progress_payload(db, actor, count_list)
    payload["import"] = summary
    return payload


def open_count_list(db, actor, list_id):
    count_list = _lock_list(db, list_id)
    if count_list.status == "open":
        return progress_payload(db, actor, count_list)
    if count_list.status != "draft":
        raise ApiError(400, "Only a draft count list can be opened. Request a recount to send an in-review list back to the floor.")
    count_list.status = "open"
    count_list.opened_at = now()
    record_audit(db, actor, "count_list.open", "count_list", count_list.id, "Opened count list {}.".format(count_list.name))
    return progress_payload(db, actor, count_list)


def delete_count_list(db, actor, list_id):
    count_list = _lock_list(db, list_id)
    name = count_list.name
    status = count_list.status
    parts = db.scalar(select(func.count()).select_from(CountListItem).where(CountListItem.count_list_id == list_id)) or 0
    # Child rows first — count_entries reference count_sessions.
    db.execute(delete(CountEntry).where(CountEntry.count_list_id == list_id))
    db.execute(delete(CountSession).where(CountSession.count_list_id == list_id))
    db.execute(delete(CountListItem).where(CountListItem.count_list_id == list_id))
    db.execute(delete(RecountRequest).where(RecountRequest.count_list_id == list_id))
    db.execute(delete(SubmissionReceipt).where(SubmissionReceipt.count_list_id == list_id))
    db.delete(count_list)
    record_audit(
        db, actor, "count_list.delete", "count_list", list_id,
        "Deleted count list {} (was {}, {} parts). This cannot be undone.".format(name, status, parts),
        before={"name": name, "status": status, "parts": parts},
    )
    return {"ok": True, "id": list_id, "name": name}


def review_count_list(db, actor, list_id):
    count_list = _lock_list(db, list_id)
    if count_list.status == "review":
        return progress_payload(db, actor, count_list)
    if count_list.status != "open":
        raise ApiError(400, "Only an open count can be sent for review.")
    progress = progress_payload(db, actor, count_list)
    if progress["totals"]["counted"] < 1:
        raise ApiError(400, "Count at least one part before sending the list for review.")
    count_list.status = "review"
    count_list.reviewed_at = now()
    record_audit(db, actor, "count_list.review", "count_list", count_list.id, "Sent count list {} for review.".format(count_list.name))
    return progress_payload(db, actor, count_list)


def recount_count_list(db, actor, list_id, part_numbers, reason):
    count_list = _lock_list(db, list_id)
    if count_list.status == "approved":
        raise ApiError(400, "This count is approved and cannot be recounted.")
    if count_list.status == "draft":
        raise ApiError(400, "Open the count list before requesting a recount.")
    reason = clean_text(reason, "a reason", 400, required=True)
    if len(reason) < 3:
        raise ApiError(422, "Enter a reason for the recount.")
    items = {item.part_number: item for item in _items_for(db, count_list.id)}
    selected = []
    for raw in part_numbers or []:
        product = find_product(db, raw) if str(raw or "").strip() else None
        part = product.part_number if product else None
        if part is None or part not in items:
            raise ApiError(400, "{} is not on this count list.".format(str(raw).strip() or "A part"))
        if part not in selected:
            selected.append(part)
    if not selected:
        raise ApiError(400, "Choose at least one part to recount.")
    entries = db.scalars(select(CountEntry).where(CountEntry.count_list_id == count_list.id, CountEntry.status == "submitted", CountEntry.part_number.in_(selected))).all()
    for entry in entries:
        entry.status = "voided"
    for part in selected:
        if items[part].locked:
            _clear_item_lock(items[part])
    count_list.status = "open"
    recount = RecountRequest(
        id=str(uuid4()), count_list_id=count_list.id, part_numbers=dump_json(selected),
        reason=reason, requested_by=actor.id, voided_entries=len(entries), created_at=now(),
    )
    db.add(recount)
    record_audit(db, actor, "count_list.recount", "count_list", count_list.id, "Requested a recount of {} part{} on {}.".format(len(selected), "" if len(selected) == 1 else "s", count_list.name), after={"parts": selected, "reason": reason, "voided_entries": len(entries)})
    return progress_payload(db, actor, count_list)


def approve_count_list(db, actor, list_id):
    count_list = _lock_list(db, list_id)
    if count_list.status == "approved":
        raise ApiError(400, "This count list is already approved.")
    if count_list.status not in {"open", "review"}:
        raise ApiError(400, "Open the count list before approving it.")
    progress = progress_payload(db, actor, count_list)
    if progress["totals"]["uncounted"]:
        raise ApiError(400, "Every part needs a count, including zero for parts you cannot find, before this list can be approved.")
    count_list.status = "approved"
    count_list.approved_at = now()
    count_list.approved_by = actor.id
    record_audit(db, actor, "count_list.approve", "count_list", count_list.id, "Approved count list {}.".format(count_list.name), after={"discrepancies": progress["totals"]["discrepancies"]})
    return progress_payload(db, actor, count_list)


def _replay(receipt, actor, count_list_id, digest):
    if receipt.user_id != actor.id or receipt.count_list_id != count_list_id or receipt.body_hash != digest:
        raise ApiError(409, "This submission id was already used for a different count.")
    payload = load_json(receipt.response_json, {})
    payload["replayed"] = True
    return payload


def restore_scan_history(db):
    """Recover pre-history scans from receipts without adding to stock totals."""
    missing = db.execute(select(CountEntry, Location.barcode, CountSession.started_by)
        .join(Location, Location.id == CountEntry.location_id)
        .join(CountSession, CountSession.id == CountEntry.session_id)
        .where(CountSession.team_key.startswith("scan:"), CountEntry.status == "submitted",
               ~select(BayScan.id).where(BayScan.entry_id == CountEntry.id).exists())).all()
    for entry, bay, user_id in missing:
        first = db.get(SubmissionReceipt, entry.idempotency_key)
        if not first:
            continue
        receipts = db.scalars(select(SubmissionReceipt).where(
            SubmissionReceipt.user_id == user_id, SubmissionReceipt.count_list_id == entry.count_list_id,
            SubmissionReceipt.created_at >= first.created_at, SubmissionReceipt.created_at <= entry.submitted_at
        ).order_by(SubmissionReceipt.created_at))
        history = []
        for receipt in receipts:
            data = load_json(receipt.response_json, {})
            if data.get("bay") == bay and data.get("part_number") == entry.part_number:
                history.append(BayScan(id=str(uuid4()), entry_id=entry.id, user_id=user_id, code="",
                                       pieces=data["pieces"], scanned_at=receipt.created_at))
        if sum(scan.pieces for scan in history) == entry.quantity:
            db.add_all(history)


def edit_scan(db, actor, list_id, scan_id, packages, version):
    count_list = _lock_list(db, list_id)
    admin_removal = packages is None and actor.role == "admin"
    if count_list.status != "open" and not (admin_removal and count_list.status == "review"):
        raise ApiError(409, "This list is no longer open for counting.")
    scan = db.get(BayScan, scan_id)
    entry = db.get(CountEntry, scan.entry_id) if scan else None
    if not entry or entry.count_list_id != list_id or entry.status != "submitted":
        raise ApiError(404, "This scan is no longer on the list.")
    if scan.user_id != actor.id and not admin_removal:
        raise ApiError(403, "You can only edit your own scans.")
    if _list_item(db, count_list, entry.part_number).locked:
        raise ApiError(409, "This part is locked.")
    if version != scan.version:
        raise ApiError(409, "This scan has changed. Refresh the list and check the quantity.")
    if packages is None:
        location = db.get(Location, entry.location_id)
        removed = scan.packages * scan.pieces
        remaining = entry.quantity - removed
        if remaining < 0:
            raise ApiError(409, "The scan exceeds the recorded quantity. Check this bay.")
        if remaining:
            entry.quantity = remaining
            db.delete(scan)
        else:
            # Keep the original line for reconciliation, freeing the bay for a rescan.
            entry.status = "voided"
        result = {"scan_id": scan.id, "part_number": entry.part_number, "area": location.area,
                  "bay": location.barcode, "quantity": remaining}
        record_audit(db, actor, "count.scan.remove", "count_list", list_id,
                     f"Removed {scan.packages} × {scan.pieces} of {entry.part_number} at {location.area} bay {location.barcode}.",
                     before={"counter_id": scan.user_id, "packages": scan.packages, "pieces": scan.pieces, "code": scan.code,
                             "scanned_at": iso(scan.scanned_at)}, after=result)
        db.flush()
        return result
    previous = scan.packages
    quantity = entry.quantity + (packages - previous) * scan.pieces
    if quantity > 1_000_000:
        raise ApiError(422, "Quantity exceeds the limit for this bay.")
    entry.quantity = quantity
    scan.packages = packages
    scan.version += 1
    bay = db.get(Location, entry.location_id).barcode
    result = {"scan_id": scan.id, "part_number": entry.part_number, "bay": bay,
              "packages": packages, "pieces": scan.pieces, "quantity": quantity}
    record_audit(db, actor, "count.scan.edit", "count_list", list_id,
                 f"Changed {entry.part_number} at {bay} from {previous} to {packages} × {scan.pieces}.",
                 before={"packages": previous}, after=result)
    db.flush()
    return result


def scan_count_item(db, actor, list_id, area, bay, code, key, mode="product", expected_part=None, expected_pieces=None):
    area = clean_area(area, required=True)
    code = clean_barcode(code)
    bay = clean_barcode(bay) if bay else ""
    key = clean_idempotency_key(key)
    fields = {"area": area, "bay": bay, "code": code}
    if expected_part is not None or expected_pieces is not None:
        fields.update(part_number=expected_part, pieces=expected_pieces)
    if mode != "product":
        fields["mode"] = mode
    digest = body_hash(fields)
    # Serialize increments with review, recount and other scans of this list.
    count_list = _lock_list(db, list_id)
    receipt = db.get(SubmissionReceipt, key)
    if receipt:
        return _replay(receipt, actor, list_id, digest)
    if count_list.status != "open":
        raise ApiError(409, "This list is no longer open for counting.")
    label = db.get(ProductBarcode, code)
    product = db.get(Product, label.part_number) if label else None
    if not label and PART_RE.fullmatch(code):
        product = find_product(db, code)
    if mode != "product":
        known = find_location(db, code, area)
        if product and (known or mode == "bay"):
            raise ApiError(422, "This code matches a product. Check the bay number or enter the product manually.")
        new_bay = not product and numeric_bay(code)
        if known or mode == "bay" or new_bay:
            if known is None:
                scan_location(db, actor, code, area)
                known = find_location(db, code, area)
            if not known or known.area != area:
                raise ApiError(422, "That bay belongs to a different warehouse area. Select its area first.")
            result = {"switched": True, "bay": known.barcode, "area": known.area}
            db.add(SubmissionReceipt(idempotency_key=key, user_id=actor.id, count_list_id=list_id,
                                     body_hash=digest, response_json=dump_json(result), created_at=now()))
            db.flush()
            return result
    location = find_location(db, bay, area) if bay else None
    if not location or location.area != area:
        raise ApiError(422, "Scan a bay registered in the selected area.")
    item = None if not product else db.scalar(select(CountListItem).where(
        CountListItem.count_list_id == list_id, CountListItem.part_number == product.part_number))
    if not item:
        raise ApiError(422, "That barcode or part number is not on this list.")
    if item.locked:
        raise ApiError(409, "This part is locked. The original counter or an administrator can unlock it.")
    part, pieces = product.part_number, label.pieces if label else 1
    if ((expected_part is not None and expected_part != part) or
            (expected_pieces is not None and expected_pieces != pieces)):
        raise ApiError(409, "The product or pack size changed. Verify the label before counting again.")
    kind = AREAS[area]["storage"]
    pallet = "Bay scan" if kind == "pallet" else ""
    marker = dedupe_key(list_id, location.id, part, kind, pallet)
    session_key = "scan:" + actor.id
    entry = db.scalar(select(CountEntry).where(CountEntry.dedupe_key == marker, CountEntry.status == "submitted"))
    stamp = now()
    if entry:
        if db.get(CountSession, entry.session_id).team_key != session_key:
            raise ApiError(409, "Another counter already recorded this part at this bay. Check the count before continuing.")
        entry.quantity += pieces
        entry.submitted_at = stamp
    else:
        session = db.scalar(select(CountSession).where(CountSession.count_list_id == list_id,
                                                       CountSession.team_key == session_key))
        if not session:
            name = (actor.display_name or actor.username)[:60]
            session = CountSession(id=str(uuid4()), count_list_id=list_id, team_key=session_key,
                                   team_name=name, member_one=name, member_two="", started_by=actor.id, created_at=stamp)
            db.add(session)
            db.flush()
        for missing in db.scalars(select(CountEntry).where(CountEntry.count_list_id == list_id,
                CountEntry.part_number == part, CountEntry.status == "submitted", CountEntry.kind == "unfound")):
            missing.status = "voided"
        entry = CountEntry(id=str(uuid4()), count_list_id=list_id, session_id=session.id, location_id=location.id,
                           part_number=part, kind=kind, pallet_key=pallet, quantity=pieces, dedupe_key=marker,
                           status="submitted", idempotency_key=key, submitted_at=stamp)
        db.add(entry)
    if entry.quantity > 1_000_000:
        raise ApiError(422, "Quantity exceeds the limit for this bay.")
    db.flush()
    scan = BayScan(id=str(uuid4()), entry_id=entry.id, user_id=actor.id, code=code,
                   pieces=pieces, scanned_at=stamp)
    db.add(scan)
    result = {"scan_id": scan.id, "part_number": part, "pieces": pieces, "bay": location.barcode, "quantity": entry.quantity}
    db.add(SubmissionReceipt(idempotency_key=key, user_id=actor.id, count_list_id=list_id,
                             body_hash=digest, response_json=dump_json(result), created_at=stamp))
    record_audit(db, actor, "count.scan", "count_list", list_id,
                 f"Scanned {pieces} of {part} at {area} {bay}.", after=result)
    db.flush()
    return result


def submit_entries(db, actor, list_id, team, first, second, idempotency, location_barcode, lines):
    team = normalize_team(team)
    if team_key(team).startswith("scan:"):
        raise ApiError(422, "Choose a different team name.")
    first, second = distinct_pair(member_name(first, "the first team member"), member_name(second, "the second team member"))
    idempotency = clean_idempotency_key(idempotency)
    if not lines:
        raise ApiError(422, "Enter at least one quantity.")
    if len(lines) > 200:
        raise ApiError(422, "Submit up to 200 lines at a time.")
    normalized = []
    for line in lines:
        kind = line.get("kind")
        if kind not in {"pallet", "loose", "unfound"}:
            raise ApiError(422, "Each count line must be a pallet, loose stock, or a part that was not found.")
        product = find_product(db, line.get("part_number", ""))
        if product is None:
            raise ApiError(404, "Part {} is not in the product records.".format(line.get("part_number", "")))
        try:
            quantity = parse_qty(line.get("quantity"))
        except ValueError:
            raise ApiError(422, "Enter a whole quantity for {}.".format(product.part_number))
        if quantity > 1_000_000:
            raise ApiError(422, "Quantity for {} is too large.".format(product.part_number))
        pallet_key = ""
        if kind == "pallet":
            pallet_key = clean_pallet_key(line.get("pallet_key", ""))
        elif kind == "unfound" and quantity != 0:
            raise ApiError(422, "A part that was not found must be recorded as quantity 0.")
        normalized.append({"part_number": product.part_number, "kind": kind, "quantity": quantity, "pallet_key": pallet_key})
    kinds = {line["kind"] for line in normalized}
    if "unfound" in kinds and kinds != {"unfound"}:
        raise ApiError(422, "Record a missing part separately from a location count.")
    barcode = None
    if "unfound" not in kinds:
        if not location_barcode:
            raise ApiError(422, "Scan a warehouse location before submitting quantities.")
        barcode = clean_barcode(location_barcode)
    elif location_barcode:
        raise ApiError(422, "A not-found count does not use a location barcode.")
    digest = body_hash({"team": team_key(team), "members": sorted([first.casefold(), second.casefold()]), "location": barcode.casefold() if barcode else None, "lines": normalized})
    receipt = db.get(SubmissionReceipt, idempotency)
    if receipt:
        return _replay(receipt, actor, list_id, digest)
    count_list = _lock_list(db, list_id)
    if count_list.status == "approved":
        raise ApiError(400, "This count is approved and cannot be changed.")
    if count_list.status == "review":
        raise ApiError(400, "This count is in review. An administrator must request a recount before teams can enter quantities.")
    if count_list.status != "open":
        raise ApiError(400, "This count list is not open yet.")
    items = {item.part_number: item for item in _items_for(db, count_list.id)}
    for line in normalized:
        if line["part_number"] not in items:
            raise ApiError(400, "{} is not on this count list.".format(line["part_number"]))
        if items[line["part_number"]].locked:
            raise ApiError(409, "{} is locked. The original counter or an administrator can unlock it.".format(line["part_number"]))
    location = None
    if barcode:
        location = find_location(db, barcode)
        if location is None:
            raise ApiError(422, "Scan this barcode from the count screen so the location can be registered before you submit quantities.")
        storage = AREAS[location.area]["storage"]
        expected_kind = "pallet" if storage == "pallet" else "loose"
        if any(line["kind"] != expected_kind for line in normalized):
            if storage == "pallet":
                raise ApiError(422, "{} holds pallets. Enter each pallet and its quantity.".format(AREAS[location.area]["label"]))
            raise ApiError(422, "{} holds loose stock. Enter a loose quantity for each part.".format(AREAS[location.area]["label"]))
    seen = set()
    for line in normalized:
        key = dedupe_key(count_list.id, location.id if location else None, line["part_number"], line["kind"], line["pallet_key"])
        if key in seen:
            raise ApiError(422, "Each pallet or shelf quantity can be entered once per submission.")
        seen.add(key)
        line["dedupe_key"] = key
    if location is not None:
        part_numbers = {line["part_number"] for line in normalized}
        prior_unfound = db.scalars(select(CountEntry).where(
            CountEntry.count_list_id == count_list.id,
            CountEntry.status == "submitted",
            CountEntry.kind == "unfound",
            CountEntry.part_number.in_(part_numbers),
        )).all()
        for entry in prior_unfound:
            entry.status = "voided"
    else:
        for line in normalized:
            located = db.scalar(select(func.count()).select_from(CountEntry).where(
                CountEntry.count_list_id == count_list.id,
                CountEntry.status == "submitted",
                CountEntry.part_number == line["part_number"],
                CountEntry.kind != "unfound",
            ))
            if located:
                raise ApiError(409, "{} already has location counts. Ask an administrator to request a recount before recording it as not found.".format(line["part_number"]))
    session = db.scalar(select(CountSession).where(CountSession.count_list_id == count_list.id, CountSession.team_key == team_key(team)))
    if session is None:
        session = CountSession(
            id=str(uuid4()), count_list_id=count_list.id, team_name=team, team_key=team_key(team),
            member_one=first, member_two=second, started_by=actor.id, created_at=now(),
        )
        db.add(session)
        db.flush()
    elif not same_pair(session.member_one, session.member_two, first, second):
        raise ApiError(409, "This team name is already used by a different pair on this count list.")
    submitted_at = now()
    created_entries = []
    for line in normalized:
        entry = CountEntry(
            id=str(uuid4()), count_list_id=count_list.id, session_id=session.id,
            location_id=location.id if location else None, part_number=line["part_number"],
            kind=line["kind"], pallet_key=line["pallet_key"], quantity=line["quantity"],
            dedupe_key=line["dedupe_key"], status="submitted", idempotency_key=idempotency,
            submitted_at=submitted_at,
        )
        db.add(entry)
        created_entries.append(entry)
    response = {
        "replayed": False,
        "count_list_id": count_list.id,
        "session_id": session.id,
        "team_name": session.team_name,
        "location": None if location is None else {
            "id": location.id, "barcode": location.barcode, "area": location.area,
            "area_label": AREAS[location.area]["label"], "kind": location.kind,
        },
        "entries": [{
            "id": entry.id, "part_number": entry.part_number, "kind": entry.kind,
            "pallet_key": entry.pallet_key, "quantity": entry.quantity,
        } for entry in created_entries],
    }
    db.add(SubmissionReceipt(
        idempotency_key=idempotency, user_id=actor.id, count_list_id=count_list.id,
        body_hash=digest, response_json=dump_json(response), created_at=submitted_at,
    ))
    try:
        db.flush()
    except IntegrityError as exc:
        kind = integrity_kind(exc)
        db.rollback()
        if kind == "idempotency":
            receipt = db.get(SubmissionReceipt, idempotency)
            if receipt:
                return _replay(receipt, actor, list_id, digest)
        if kind == "duplicate":
            raise ApiError(409, "This count was already submitted for that location. Ask an administrator to request a recount before entering it again.")
        if kind == "team":
            raise ApiError(409, "This team was just started from another device. Submit the count again.")
        raise ApiError(409, "That count could not be saved because another device changed it. Refresh and try again.")
    record_audit(
        db, actor, "count.submit", "count_list", count_list.id,
        "{} submitted {} line{} for {}.".format(team, len(created_entries), "" if len(created_entries) == 1 else "s", count_list.name),
        after={"team": team, "members": [first, second], "barcode": barcode, "lines": response["entries"]},
    )
    return response


def export_count(db, actor, list_id):
    count_list = _require_list(db, list_id)
    if count_list.status == "draft":
        raise ApiError(400, "Open the count list before exporting it.")
    progress = progress_payload(db, actor, count_list)
    entries = db.scalars(select(CountEntry).where(CountEntry.count_list_id == count_list.id).order_by(CountEntry.submitted_at)).all()
    location_ids = {entry.location_id for entry in entries if entry.location_id}
    locations = {location.id: location for location in db.scalars(select(Location).where(Location.id.in_(location_ids))).all()} if location_ids else {}
    sessions = {session.id: session for session in db.scalars(select(CountSession).where(CountSession.count_list_id == count_list.id)).all()}
    workbook = Workbook()
    summary = workbook.active
    summary.title = "Reconciled inventory"
    header_font = Font(bold=True, color="080A0B")
    header_fill = PatternFill("solid", fgColor="D4EBF8")
    summary.append(["Count list", count_list.name])
    summary.append(["Status", count_list.status])
    summary.append(["Expected quantities hidden from counters", "Yes" if count_list.hide_expected else "No"])
    summary.append(["Generated", iso(now())])
    summary.append([])
    headers = ["Part number", "Description", "Product family", "Product type", "Expected quantity", "Counted quantity", "Variance", "Locations", "Teams", "Line status", "Locked", "Matched at (UTC)", "Locked by"]
    summary.append(headers)
    for cell in summary[6]:
        cell.font = header_font
        cell.fill = header_fill
    for item in progress["items"]:
        location_text = ", ".join(
            "{} {} {}".format(row["area_label"], row["barcode"], row["pallet_key"]).strip()
            for row in item["locations"] if row["barcode"]
        )
        summary.append([
            item["part_number"], item["description"], item["product_family"], item["product_type"],
            item["expected_qty"], item["actual_qty"] if item["counted"] else None,
            item["variance"] if item["counted"] else None,
            location_text, ", ".join(item["teams"]),
            "Counted" if item["counted"] else "Not counted",
            "Yes" if item.get("locked") else "No", item.get("locked_at"), item.get("locked_by_name"),
        ])
    for index, width in enumerate([18, 36, 20, 20, 20, 20, 14, 40, 24, 16, 12, 34, 32], start=1):
        summary.column_dimensions[get_column_letter(index)].width = width
    summary.freeze_panes = "A7"
    summary.auto_filter.ref = "A6:K{}".format(max(6, 6 + len(progress["items"])))
    detail = workbook.create_sheet("Count lines")
    detail_headers = ["Part number", "Location", "Area", "Kind", "Pallet", "Quantity", "Team", "Members", "Status", "Submitted"]
    detail.append(detail_headers)
    for cell in detail[1]:
        cell.font = header_font
        cell.fill = header_fill
    for entry in entries:
        location = locations.get(entry.location_id)
        session = sessions.get(entry.session_id)
        detail.append([
            entry.part_number,
            location.barcode if location else "",
            AREAS[location.area]["label"] if location else "",
            entry.kind,
            entry.pallet_key,
            entry.quantity,
            session.team_name if session else "",
            " & ".join(filter(None, (session.member_one, session.member_two))) if session else "",
            entry.status,
            iso(entry.submitted_at),
        ])
    for index, width in enumerate([18, 18, 12, 12, 14, 12, 20, 28, 14, 24], start=1):
        detail.column_dimensions[get_column_letter(index)].width = width
    detail.freeze_panes = "A2"
    buffer = BytesIO()
    workbook.save(buffer)
    slug = "".join(char.lower() if char.isalnum() else "-" for char in count_list.name).strip("-") or "count"
    return buffer.getvalue(), "inventory-reconcile-{}.xlsx".format(slug[:40])


def list_audit(db, limit, offset):
    limit = 100 if limit is None else max(1, min(int(limit), 500))
    offset = 0 if offset is None else max(0, int(offset))
    total = db.scalar(select(func.count()).select_from(AuditEvent)) or 0
    events = db.scalars(select(AuditEvent).order_by(AuditEvent.created_at.desc(), AuditEvent.id.desc()).limit(limit).offset(offset)).all()
    return {
        "total": total,
        "items": [{
            "id": event.id,
            "created_at": iso(event.created_at),
            "actor_name": event.actor_name,
            "role": event.role,
            "action": event.action,
            "entity_type": event.entity_type,
            "entity_id": event.entity_id,
            "summary": event.summary,
            "before": load_json(event.before_json, None),
            "after": load_json(event.after_json, None),
        } for event in events],
    }


def areas():
    return areas_payload()
