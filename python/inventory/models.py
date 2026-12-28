from datetime import datetime
from typing import List, Optional

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint, func, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    username: Mapped[str] = mapped_column(String(40), unique=True)
    display_name: Mapped[str] = mapped_column(String(80))
    password_hash: Mapped[str] = mapped_column(String(200))
    role: Mapped[str] = mapped_column(String(20))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ProductBarcode(Base):
    __tablename__ = "product_barcodes"
    barcode: Mapped[str] = mapped_column(String(80), primary_key=True)
    part_number: Mapped[str] = mapped_column(ForeignKey("products.part_number"), index=True)
    product_name: Mapped[str] = mapped_column(String(160))
    pieces: Mapped[int] = mapped_column(Integer)


class Product(Base):
    barcodes: Mapped[List[ProductBarcode]] = relationship(order_by=ProductBarcode.barcode)
    __tablename__ = "products"
    part_number: Mapped[str] = mapped_column(String(64), primary_key=True)
    product_name: Mapped[str] = mapped_column(String(160), default="")
    description: Mapped[str] = mapped_column(String(400), default="")
    product_family: Mapped[str] = mapped_column(String(120), default="", index=True)
    product_type: Mapped[str] = mapped_column(String(120), default="", index=True)
    expected_qty: Mapped[int] = mapped_column(Integer, default=0)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Location(Base):
    __tablename__ = "locations"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    barcode: Mapped[str] = mapped_column(String(80))
    area: Mapped[str] = mapped_column(String(16), index=True)
    kind: Mapped[str] = mapped_column(String(16))
    created_by: Mapped[str] = mapped_column(String(36))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Pallet(Base):
    __tablename__ = "pallets"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    location_id: Mapped[str] = mapped_column(ForeignKey("locations.id"), index=True)
    part_number: Mapped[str] = mapped_column(String(64), index=True)
    quantity: Mapped[int] = mapped_column(Integer)
    slot_label: Mapped[str] = mapped_column(String(40), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class LooseStock(Base):
    __tablename__ = "loose_stock"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    location_id: Mapped[str] = mapped_column(ForeignKey("locations.id"), index=True)
    part_number: Mapped[str] = mapped_column(String(64))
    quantity: Mapped[int] = mapped_column(Integer)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    __table_args__ = (UniqueConstraint("location_id", "part_number", name="uq_loose_location_part"),)


class CountFolder(Base):
    __tablename__ = "count_folders"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    name_key: Mapped[str] = mapped_column(String(240), unique=True)


class CountList(Base):
    __tablename__ = "count_lists"
    folder_id: Mapped[Optional[str]] = mapped_column(ForeignKey("count_folders.id"), nullable=True)
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(20), index=True)
    hide_expected: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[str] = mapped_column(String(36))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    opened_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    approved_by: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)


class CountListItem(Base):
    __tablename__ = "count_list_items"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    count_list_id: Mapped[str] = mapped_column(ForeignKey("count_lists.id"), index=True)
    part_number: Mapped[str] = mapped_column(String(64))
    description: Mapped[str] = mapped_column(String(400), default="")
    product_family: Mapped[str] = mapped_column(String(120), default="")
    product_type: Mapped[str] = mapped_column(String(120), default="")
    expected_qty: Mapped[int] = mapped_column(Integer, default=0)
    locked: Mapped[bool] = mapped_column(Boolean, default=False)
    locked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    locked_by: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    __table_args__ = (UniqueConstraint("count_list_id", "part_number", name="uq_count_item_part"),)


class CountSession(Base):
    __tablename__ = "count_sessions"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    count_list_id: Mapped[str] = mapped_column(ForeignKey("count_lists.id"), index=True)
    team_name: Mapped[str] = mapped_column(String(60))
    team_key: Mapped[str] = mapped_column(String(60))
    member_one: Mapped[str] = mapped_column(String(60))
    member_two: Mapped[str] = mapped_column(String(60))
    started_by: Mapped[str] = mapped_column(String(36))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    __table_args__ = (UniqueConstraint("count_list_id", "team_key", name="uq_count_session_team"),)


class CountEntry(Base):
    __tablename__ = "count_entries"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    count_list_id: Mapped[str] = mapped_column(ForeignKey("count_lists.id"), index=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("count_sessions.id"))
    location_id: Mapped[Optional[str]] = mapped_column(ForeignKey("locations.id"), nullable=True)
    part_number: Mapped[str] = mapped_column(String(64), index=True)
    kind: Mapped[str] = mapped_column(String(16))
    pallet_key: Mapped[str] = mapped_column(String(40), default="")
    quantity: Mapped[int] = mapped_column(Integer)
    dedupe_key: Mapped[str] = mapped_column(String(240))
    status: Mapped[str] = mapped_column(String(20), default="submitted")
    idempotency_key: Mapped[str] = mapped_column(String(80), index=True)
    submitted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    __table_args__ = (
        Index("uq_count_entry_open", "dedupe_key", unique=True, postgresql_where=text("status = 'submitted'"), sqlite_where=text("status = 'submitted'")),
    )


class BayScan(Base):
    __tablename__ = "bay_scans"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    entry_id: Mapped[str] = mapped_column(ForeignKey("count_entries.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(String(36))
    code: Mapped[str] = mapped_column(String(80))
    pieces: Mapped[int] = mapped_column(Integer)
    packages: Mapped[int] = mapped_column(Integer, default=1)
    version: Mapped[int] = mapped_column(Integer, default=1)
    scanned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class SubmissionReceipt(Base):
    __tablename__ = "submission_receipts"
    idempotency_key: Mapped[str] = mapped_column(String(80), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(36))
    count_list_id: Mapped[str] = mapped_column(String(36))
    body_hash: Mapped[str] = mapped_column(String(64))
    response_json: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class RecountRequest(Base):
    __tablename__ = "recount_requests"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    count_list_id: Mapped[str] = mapped_column(ForeignKey("count_lists.id"), index=True)
    part_numbers: Mapped[str] = mapped_column(Text)
    reason: Mapped[str] = mapped_column(String(400))
    requested_by: Mapped[str] = mapped_column(String(36))
    voided_entries: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AuditEvent(Base):
    __tablename__ = "inventory_audit_events"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    actor_id: Mapped[str] = mapped_column(String(36))
    actor_name: Mapped[str] = mapped_column(String(80))
    role: Mapped[str] = mapped_column(String(20))
    action: Mapped[str] = mapped_column(String(60), index=True)
    entity_type: Mapped[str] = mapped_column(String(40))
    entity_id: Mapped[str] = mapped_column(String(80))
    summary: Mapped[str] = mapped_column(String(500))
    before_json: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    after_json: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


# Short numeric bays repeat in each warehouse area. Other labels remain globally unique.
area_bay_index = Index("uq_locations_area_barcode_ci", Location.area, func.lower(Location.barcode), unique=True)
global_label_index = Index(
    "uq_locations_barcode_label_ci", func.lower(Location.barcode), unique=True,
    postgresql_where=text("barcode !~ '^[0-9]{1,4}$'"),
    sqlite_where=text("length(barcode) > 4 OR barcode GLOB '*[^0-9]*'"),
)
