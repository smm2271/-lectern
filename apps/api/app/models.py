import uuid
import secrets
from datetime import datetime, timezone
from sqlalchemy import (
    String,
    DateTime,
    Integer,
    JSON,
    ForeignKey,
    UniqueConstraint,
    Boolean,
    LargeBinary,
)
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.types import TypeDecorator


class UTCDateTime(TypeDecorator):
    impl = DateTime(timezone=True)
    cache_ok = True

    def process_result_value(self, value, dialect):
        return (
            value.replace(tzinfo=timezone.utc)
            if value and value.tzinfo is None
            else value
        )


from .db import Base


def uid():
    return str(uuid.uuid4())


def now():
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    username: Mapped[str] = mapped_column(String(80), unique=True)
    password_hash: Mapped[str]


class Credential(Base):
    __tablename__ = "credentials"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    csrf: Mapped[str]


class Classroom(Base):
    __tablename__ = "classroom_sessions"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    title: Mapped[str]
    code: Mapped[str] = mapped_column(String(10), unique=True)
    identity_mode: Mapped[str]
    manifest: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    native_document: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    version: Mapped[int] = mapped_column(Integer, default=0)
    state: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)


class Participant(Base):
    __tablename__ = "participants"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    session_id: Mapped[str] = mapped_column(ForeignKey("classroom_sessions.id"))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    nickname: Mapped[str | None] = mapped_column(nullable=True)


class Ticket(Base):
    __tablename__ = "ws_tickets"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("classroom_sessions.id"))
    principal_id: Mapped[str]
    role: Mapped[str]
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    credential_hash: Mapped[str | None] = mapped_column(nullable=True)


class Command(Base):
    __tablename__ = "session_commands"
    __table_args__ = (UniqueConstraint("session_id", "principal_id", "command_id"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    session_id: Mapped[str] = mapped_column(ForeignKey("classroom_sessions.id"))
    principal_id: Mapped[str]
    command_id: Mapped[str]
    payload_hash: Mapped[str]
    result: Mapped[dict] = mapped_column(JSON)


class Event(Base):
    __tablename__ = "session_events"
    __table_args__ = (UniqueConstraint("session_id", "sequence"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("classroom_sessions.id"))
    sequence: Mapped[int]
    payload: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)


class QuestionRun(Base):
    __tablename__ = "question_runs"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    session_id: Mapped[str] = mapped_column(ForeignKey("classroom_sessions.id"))
    definition: Mapped[dict] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(default="draft")
    visibility: Mapped[str] = mapped_column(default="live")
    revealed: Mapped[bool] = mapped_column(Boolean, default=False)
    deadline_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class Response(Base):
    __tablename__ = "responses"
    __table_args__ = (UniqueConstraint("run_id", "participant_id"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    run_id: Mapped[str] = mapped_column(ForeignKey("question_runs.id"))
    participant_id: Mapped[str] = mapped_column(ForeignKey("participants.id"))
    answer: Mapped[dict] = mapped_column(JSON)


class Board(Base):
    __tablename__ = "qa_boards"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    session_id: Mapped[str] = mapped_column(ForeignKey("classroom_sessions.id"))
    title: Mapped[str]
    is_main: Mapped[bool] = mapped_column(Boolean, default=False)
    moderation: Mapped[bool] = mapped_column(Boolean, default=False)
    is_open: Mapped[bool] = mapped_column(Boolean, default=True)


class Question(Base):
    __tablename__ = "qa_questions"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    board_id: Mapped[str] = mapped_column(ForeignKey("qa_boards.id"))
    participant_id: Mapped[str | None] = mapped_column(
        ForeignKey("participants.id"), nullable=True
    )
    source_ref: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    text: Mapped[str]
    anonymous: Mapped[bool] = mapped_column(Boolean, default=True)
    status: Mapped[str] = mapped_column(default="visible")
    highlighted: Mapped[bool] = mapped_column(Boolean, default=False)


class Vote(Base):
    __tablename__ = "qa_votes"
    question_id: Mapped[str] = mapped_column(
        ForeignKey("qa_questions.id"), primary_key=True
    )
    participant_id: Mapped[str] = mapped_column(
        ForeignKey("participants.id"), primary_key=True
    )


class Presentation(Base):
    __tablename__ = "presentations"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    title: Mapped[str]
    head: Mapped[int] = mapped_column(Integer, default=1)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)


class Revision(Base):
    __tablename__ = "presentation_revisions"
    __table_args__ = (UniqueConstraint("presentation_id", "number"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    presentation_id: Mapped[str] = mapped_column(ForeignKey("presentations.id"))
    number: Mapped[int]
    document: Mapped[dict] = mapped_column(JSON)
    message: Mapped[str]
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)


class PresentationShare(Base):
    __tablename__ = "presentation_shares"
    id: Mapped[str] = mapped_column(
        String(64), primary_key=True, default=lambda: secrets.token_urlsafe(32)
    )
    revision_id: Mapped[str] = mapped_column(
        ForeignKey("presentation_revisions.id"), index=True
    )
    title: Mapped[str]
    allow_copy: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class NamedSnapshot(Base):
    __tablename__ = "presentation_snapshots"
    __table_args__ = (UniqueConstraint("presentation_id", "name"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    presentation_id: Mapped[str] = mapped_column(ForeignKey("presentations.id"))
    revision_id: Mapped[str] = mapped_column(ForeignKey("presentation_revisions.id"))
    name: Mapped[str]


class ChangeSet(Base):
    __tablename__ = "presentation_changes"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    presentation_id: Mapped[str] = mapped_column(ForeignKey("presentations.id"))
    base: Mapped[int]
    document: Mapped[dict] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(default="draft")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)


class Asset(Base):
    __tablename__ = "assets"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    presentation_id: Mapped[str | None] = mapped_column(
        ForeignKey("presentations.id"), nullable=True
    )
    staged_change_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    name: Mapped[str]
    mime: Mapped[str]
    hash: Mapped[str]
    data: Mapped[bytes] = mapped_column(LargeBinary)


class ApiToken(Base):
    __tablename__ = "author_api_tokens"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    name: Mapped[str]
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())


class ExportJob(Base):
    __tablename__ = "pdf_exports"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    revision_id: Mapped[str] = mapped_column(ForeignKey("presentation_revisions.id"))
    status: Mapped[str] = mapped_column(default="queued")
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    result: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    error: Mapped[str | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=now)
