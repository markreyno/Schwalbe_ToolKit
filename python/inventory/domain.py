import hashlib
import json
import re
from decimal import Decimal, InvalidOperation

from inventory.errors import ApiError

AREAS = {
    "WH1_BS": {"label": "WH1 BS", "kind": "rack", "storage": "pallet"},
    "WH1_OS": {"label": "WH1 OS", "kind": "shelf", "storage": "loose"},
    "WH2_BS": {"label": "WH2 BS", "kind": "rack", "storage": "pallet"},
    "WH2_OS": {"label": "WH2 OS", "kind": "shelf", "storage": "loose"},
}

PART_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,63}$")
USER_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{2,39}$")
KEY_RE = re.compile(r"^[A-Za-z0-9._:-]{8,80}$")

PART_HEADERS = {
    "part number", "part no", "part #", "part#", "part", "pn", "sku",
    "item number", "item no", "item #", "item", "item code", "product code",
    "product number", "material", "material number",
}
DESC_HEADERS = {"description", "desc", "item description", "product description", "name", "item name"}
FAMILY_HEADERS = {"product family", "family", "prod family", "item family"}
TYPE_HEADERS = {"product type", "type", "prod type", "item type"}
QTY_HEADERS = {
    "on hand", "onhand", "on-hand", "qty on hand", "quantity on hand", "qoh",
    "quantity", "qty", "expected qty", "expected quantity", "on hand qty", "qty oh",
    "ap+", "ap+ qty", "ap+ quantity", "ap plus",
}


def areas_payload():
    return [{"code": code, "label": spec["label"], "kind": spec["kind"], "storage": spec["storage"]} for code, spec in AREAS.items()]


def clean_barcode(value):
    if not isinstance(value, str):
        raise ApiError(422, "Scan a barcode.")
    barcode = value.strip()
    if not barcode or len(barcode) > 80:
        raise ApiError(422, "Barcode must be 1 to 80 characters.")
    if any(ord(char) < 32 or ord(char) == 127 for char in barcode):
        raise ApiError(422, "Barcode contains invalid characters.")
    return barcode


def clean_part(value):
    if not isinstance(value, str):
        raise ApiError(422, "Enter a part number.")
    part = " ".join(value.strip().split())
    if not PART_RE.match(part):
        raise ApiError(422, "Part numbers use letters, numbers, spaces, and . _ + - and are at most 64 characters.")
    return part


def clean_text(value, field, limit, required=False):
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise ApiError(422, "{} is not valid text.".format(field))
    text = " ".join(value.strip().split())
    if required and not text:
        raise ApiError(422, "Enter {}.".format(field))
    if any(ord(char) < 32 or ord(char) == 127 for char in text):
        raise ApiError(422, "{} contains invalid characters.".format(field))
    if len(text) > limit:
        raise ApiError(422, "{} must be {} characters or fewer.".format(field, limit))
    return text


def clean_username(value):
    username = clean_text(value, "a username", 40, required=True).lower()
    if not USER_RE.match(username):
        raise ApiError(422, "Usernames are 3 to 40 characters and use lowercase letters, numbers, dots, underscores, or hyphens.")
    return username


def clean_area(value, required):
    if value in (None, ""):
        if required:
            raise ApiError(422, "Choose a warehouse area: WH1 BS, WH1 OS, WH2 BS, or WH2 OS.")
        return None
    if value not in AREAS:
        raise ApiError(422, "Choose a warehouse area: WH1 BS, WH1 OS, WH2 BS, or WH2 OS.")
    return value


def normalize_team(value):
    return clean_text(value, "the team name", 60, required=True)


def team_key(value):
    return normalize_team(value).casefold()


def member_name(value, label):
    return clean_text(value, label, 60, required=True)


def distinct_pair(first, second):
    if first.casefold() == second.casefold():
        raise ApiError(422, "Enter two different people. Inventory counts are done in teams of two.")
    return first, second


def same_pair(stored_one, stored_two, first, second):
    return {stored_one.casefold(), stored_two.casefold()} == {first.casefold(), second.casefold()}


def clean_idempotency_key(value):
    if not isinstance(value, str) or not KEY_RE.match(value):
        raise ApiError(422, "Submission id is missing. Try the count again.")
    return value


def clean_pallet_key(value):
    key = clean_text(value, "a pallet id", 40, required=True)
    return key


def parse_qty(value, allow_blank=False):
    if value is None or value == "":
        if allow_blank:
            return 0
        raise ValueError("missing")
    if isinstance(value, bool) or isinstance(value, (list, dict)):
        raise ValueError("invalid")
    if isinstance(value, int):
        number = value
    elif isinstance(value, float):
        if not value.is_integer():
            raise ValueError("fraction")
        number = int(value)
    else:
        text = str(value).strip().replace(",", "")
        if text == "" and allow_blank:
            return 0
        try:
            decimal = Decimal(text)
        except InvalidOperation:
            raise ValueError("invalid")
        if decimal != decimal.to_integral_value():
            raise ValueError("fraction")
        number = int(decimal)
    if number < 0 or number > 10_000_000:
        raise ValueError("range")
    return number


def norm_header(value):
    text = str(value or "").strip().lower().replace("_", " ").replace(".", "")
    text = re.sub(r"\s+", " ", text)
    return text


def map_headers(header_row):
    mapping = {}
    groups = (
        ("part", PART_HEADERS),
        ("single_barcode", {"single barcode", "single-unit barcode", "single unit barcode", "unit barcode"}),
        ("package_barcode", {"package barcode", "packaged-unit barcode", "packaged unit barcode", "bundle barcode", "pack barcode"}),
        ("barcode", {"barcode", "bar code", "scan barcode", "side barcode", "ean", "ean13", "gtin"}),
        ("product_name", {"product name", "tire name"}),
        ("pieces", {"pieces", "pcs", "pieces per scan", "pieces per bundle", "pieces per package", "bundle size"}),
        ("description", DESC_HEADERS),
        ("family", FAMILY_HEADERS),
        ("type", TYPE_HEADERS),
        ("qty", QTY_HEADERS),
    )
    for index, cell in enumerate(header_row):
        name = norm_header(cell)
        if not name:
            continue
        for key, names in groups:
            if name in names and key not in mapping:
                mapping[key] = index
    if "part" not in mapping:
        raise ApiError(400, "The spreadsheet needs a part number column. Use Part Number, Item Number, or SKU in the first row.")
    return mapping


def body_hash(payload):
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True)
    return hashlib.sha256(raw.encode()).hexdigest()


def dump_json(value):
    if value is None:
        return None
    return json.dumps(value, separators=(",", ":"), sort_keys=True)


def load_json(value, fallback):
    if not value:
        return fallback
    try:
        return json.loads(value)
    except json.JSONDecodeError:
        return fallback


def integrity_kind(exc):
    message = str(getattr(exc, "orig", exc)).lower()
    if "submission_receipts" in message or "idempotency" in message:
        return "idempotency"
    if "uq_count_entry_open" in message or "dedupe_key" in message:
        return "duplicate"
    if "uq_locations_barcode" in message or "barcode" in message:
        return "barcode"
    if "uq_count_session_team" in message or "team_key" in message:
        return "team"
    if "uq_loose_location_part" in message:
        return "loose"
    if "users" in message or "username" in message:
        return "username"
    return "other"


def dedupe_key(list_id, location_id, part, kind, pallet_key):
    location = location_id or "-"
    marker = pallet_key if kind == "pallet" else kind
    return "{}|{}|{}|{}|{}".format(list_id, location, part, kind, marker)


def summarize_parts(items, entries, locations_by_id, sessions_by_id):
    grouped = {}
    for entry in entries:
        if entry.status != "submitted":
            continue
        grouped.setdefault(entry.part_number, []).append(entry)
    summarized = []
    counted = 0
    discrepancies = 0
    for item in items:
        group = grouped.get(item.part_number, [])
        located = [entry for entry in group if entry.kind != "unfound"]
        if located:
            used = located
            actual = sum(entry.quantity for entry in located)
            is_counted = True
        elif any(entry.kind == "unfound" for entry in group):
            used = [entry for entry in group if entry.kind == "unfound"]
            actual = 0
            is_counted = True
        else:
            used = []
            actual = None
            is_counted = False
        if is_counted:
            counted += 1
            variance = actual - item.expected_qty
            if variance != 0:
                discrepancies += 1
        else:
            variance = None
        locations = []
        teams = []
        for entry in used:
            session = sessions_by_id.get(entry.session_id)
            team_name = session.team_name if session else ""
            if team_name and team_name not in teams:
                teams.append(team_name)
            location = locations_by_id.get(entry.location_id) if entry.location_id else None
            locations.append({
                "barcode": location.barcode if location else "",
                "area": location.area if location else "",
                "area_label": AREAS[location.area]["label"] if location else "",
                "kind": entry.kind,
                "pallet_key": entry.pallet_key,
                "quantity": entry.quantity,
                "team_name": team_name,
            })
        summarized.append({
            "part_number": item.part_number,
            "description": item.description,
            "product_family": item.product_family,
            "product_type": item.product_type,
            "expected_qty": item.expected_qty,
            "actual_qty": actual,
            "variance": variance,
            "counted": is_counted,
            "locked": bool(item.locked),
            "locations": locations,
            "teams": teams,
        })
    return summarized, {"parts": len(items), "counted": counted, "uncounted": len(items) - counted, "discrepancies": discrepancies}
