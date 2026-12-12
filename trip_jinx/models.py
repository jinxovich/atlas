from datetime import date, datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    false,
    func,
    select,
    text,
    true,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, column_property, mapped_column


class Base(DeclarativeBase):
    pass


class Place(Base):
    __tablename__ = "places"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('country','region','city','airport')", name="place_kind"
        ),
        Index("ix_places_kind_coordinates", "kind", "latitude", "longitude"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    kind: Mapped[str] = mapped_column(String(12), index=True)
    name: Mapped[str] = mapped_column(String(250))
    name_local: Mapped[str | None] = mapped_column(String(250))
    search_text: Mapped[str] = mapped_column(Text)
    country_id: Mapped[str | None] = mapped_column(ForeignKey("places.id"), index=True)
    territory_country_name: Mapped[str | None] = mapped_column(String(250))
    region_id: Mapped[str | None] = mapped_column(ForeignKey("places.id"), index=True)
    latitude: Mapped[float] = mapped_column(Float)
    longitude: Mapped[float] = mapped_column(Float)
    code: Mapped[str | None] = mapped_column(String(24))
    scheduled_iata: Mapped[str | None] = mapped_column(String(3), index=True)
    importance: Mapped[int] = mapped_column(BigInteger, default=0)
    atlas_listed: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=true()
    )


_country = Place.__table__.alias("place_country")
Place.country_name = column_property(
    func.coalesce(
        select(func.coalesce(func.nullif(_country.c.name_local, ""), _country.c.name))
        .where(_country.c.id == Place.country_id)
        .correlate_except(_country)
        .scalar_subquery(),
        Place.territory_country_name,
    )
)


class Account(Base):
    __tablename__ = "accounts"

    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(80), unique=True)
    password_hash: Mapped[str | None] = mapped_column(String(256))
    is_admin: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=false()
    )
    display_name: Mapped[str | None] = mapped_column(String(80))
    home_city: Mapped[str | None] = mapped_column(String(120))
    travel_preferences: Mapped[str | None] = mapped_column(String(1000))
    passport_country: Mapped[str | None] = mapped_column(String(2))
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AccountActivity(Base):
    __tablename__ = "account_activity"
    __table_args__ = (
        CheckConstraint(
            "action IN ('visit_added', 'trip_created')", name="account_activity_action"
        ),
        Index("ix_account_activity_time", "occurred_at", "id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"))
    action: Mapped[str] = mapped_column(String(16))
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Mark(Base):
    __tablename__ = "marks"

    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"), primary_key=True)
    place_id: Mapped[str] = mapped_column(ForeignKey("places.id"), primary_key=True)


class Bookmark(Base):
    __tablename__ = "bookmarks"

    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"), primary_key=True)
    place_id: Mapped[str] = mapped_column(ForeignKey("places.id"), primary_key=True)


class Visit(Base):
    __tablename__ = "visits"

    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"), primary_key=True)
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    place_id: Mapped[str] = mapped_column(ForeignKey("places.id"), index=True)
    date: Mapped[str | None] = mapped_column(String(10))
    end_date: Mapped[str | None] = mapped_column(String(10))
    note: Mapped[str | None] = mapped_column(String(500))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class LoginSession(Base):
    __tablename__ = "login_sessions"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)


class AssistantTurn(Base):
    __tablename__ = "assistant_turns"
    __table_args__ = (
        Index("ix_assistant_turns_account_created", "account_id", "created_at", "id"),
    )

    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"), primary_key=True)
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    message: Mapped[str] = mapped_column(Text)
    place: Mapped[dict | None] = mapped_column(JSON)
    places: Mapped[list[dict] | None] = mapped_column(JSON)
    reply: Mapped[dict] = mapped_column(JSON)


class AssistantConversation(Base):
    __tablename__ = "assistant_conversations"

    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"), primary_key=True)
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    title: Mapped[str | None] = mapped_column(String(80))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AssistantConversationTurn(Base):
    __tablename__ = "assistant_conversation_turns"
    __table_args__ = (
        ForeignKeyConstraint(
            ["account_id", "turn_id"],
            ["assistant_turns.account_id", "assistant_turns.id"],
        ),
        ForeignKeyConstraint(
            ["account_id", "conversation_id"],
            ["assistant_conversations.account_id", "assistant_conversations.id"],
        ),
        Index("ix_conversation_turns_account_chat", "account_id", "conversation_id"),
    )

    account_id: Mapped[int] = mapped_column(primary_key=True)
    turn_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    conversation_id: Mapped[str] = mapped_column(String(36))


class Trip(Base):
    __tablename__ = "trips"
    __table_args__ = (
        CheckConstraint("status IN ('planned','completed')", name="trip_status"),
        CheckConstraint("start_on <= end_on", name="trip_date_order"),
        ForeignKeyConstraint(
            ["account_id", "assistant_turn_id"],
            ["assistant_turns.account_id", "assistant_turns.id"],
            name="trip_assistant_turn_fk",
        ),
        CheckConstraint(
            "route_option BETWEEN 0 AND 3 AND (route_option = 0 OR assistant_turn_id IS NOT NULL)",
            name="trip_route_option",
        ),
        UniqueConstraint(
            "account_id",
            "assistant_turn_id",
            "route_option",
            name="trip_assistant_route",
        ),
    )

    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"), primary_key=True)
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    title: Mapped[str] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(12))
    start_on: Mapped[date | None] = mapped_column(Date)
    end_on: Mapped[date | None] = mapped_column(Date)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    assistant_turn_id: Mapped[str | None] = mapped_column(String(36))
    route_option: Mapped[int] = mapped_column(server_default="0")
    workspace: Mapped[list[dict] | None] = mapped_column(JSON)
    workspace_version: Mapped[int] = mapped_column(server_default="0")
    share_hash: Mapped[str | None] = mapped_column(String(64), unique=True)


class TripMember(Base):
    __tablename__ = "trip_members"
    __table_args__ = (
        ForeignKeyConstraint(
            ["owner_id", "trip_id"],
            ["trips.account_id", "trips.id"],
            ondelete="CASCADE",
        ),
        CheckConstraint("role IN ('viewer', 'editor')", name="trip_member_role"),
    )

    owner_id: Mapped[int] = mapped_column(primary_key=True)
    trip_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    account_id: Mapped[int] = mapped_column(
        ForeignKey("accounts.id"), primary_key=True, index=True
    )
    role: Mapped[str] = mapped_column(String(6))


class TripConversation(Base):
    __tablename__ = "trip_conversations"
    __table_args__ = (
        ForeignKeyConstraint(["owner_id", "trip_id"], ["trips.account_id", "trips.id"]),
        ForeignKeyConstraint(
            ["account_id", "conversation_id"],
            ["assistant_conversations.account_id", "assistant_conversations.id"],
        ),
        UniqueConstraint(
            "account_id", "conversation_id", name="trip_conversation_chat"
        ),
    )

    account_id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(primary_key=True)
    trip_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    conversation_id: Mapped[str] = mapped_column(String(36))


class TripDocument(Base):
    __tablename__ = "trip_documents"
    __table_args__ = (
        ForeignKeyConstraint(
            ["owner_id", "trip_id"],
            ["trips.account_id", "trips.id"],
            ondelete="CASCADE",
        ),
        Index("ix_trip_documents_trip", "owner_id", "trip_id"),
        Index(
            "ix_trip_documents_ready_item",
            "owner_id",
            "trip_id",
            "item_id",
            unique=True,
            postgresql_where=text("ready"),
            sqlite_where=text("ready"),
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    owner_id: Mapped[int]
    trip_id: Mapped[str] = mapped_column(String(36))
    item_id: Mapped[str] = mapped_column(String(36))
    uploader_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"))
    name: Mapped[str] = mapped_column(String(160))
    size: Mapped[int]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ready: Mapped[bool] = mapped_column(Boolean, server_default=false())


class TripDocumentPart(Base):
    __tablename__ = "trip_document_parts"

    document_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("trip_documents.id", ondelete="CASCADE"),
        primary_key=True,
    )
    index: Mapped[int] = mapped_column(primary_key=True)
    content: Mapped[bytes] = mapped_column(LargeBinary)
