import asyncio, os, secrets, time
from anyio import CancelScope
from datetime import datetime, timezone, timedelta
from contextlib import asynccontextmanager
from collections import defaultdict, deque
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import FastAPI, Request, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select, func
from .db import Session
from .models import (
    User,
    Credential,
    Classroom,
    Participant,
    Ticket,
    QuestionRun,
    Board,
    Question,
    Vote,
)
from .domain import Login, CreateClassroom, Join, PollDefinition, DomainError
from .services import (
    digest,
    owned,
    principal,
    new_room,
    snapshot,
    state_of,
    publish,
    command,
    event_updates,
)
from .notifier import notifier

IDENTITY_REVALIDATE_SECONDS = 30


@asynccontextmanager
async def lifespan(app):
    from .expiration import expiration_loop

    task = asyncio.create_task(expiration_loop())
    try:
        yield
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)


COOKIE_SECURE = os.environ.get("COOKIE_SECURE", "true").lower() == "true"
ORIGINS = set(
    os.environ.get(
        "ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
    ).split(",")
)
limit = defaultdict(deque)


def throttle(key, count=60, seconds=60):
    q = limit[key]
    now = time.monotonic()
    while q and q[0] < now - seconds:
        q.popleft()
    if len(q) >= count:
        raise DomainError("RATE_LIMITED", 429)
    q.append(now)


def host(request, db, mutation=False):
    token = request.cookies.get("lectern_host")
    c = db.get(Credential, digest(token or ""))
    if not c or c.expires_at <= datetime.now(timezone.utc):
        raise DomainError("UNAUTHORIZED", 401)
    if mutation and request.headers.get("x-csrf-token") != c.csrf:
        raise DomainError("CSRF_FAILED", 403)
    return c.user_id


def optional_host(request, db):
    try:
        return host(request, db)
    except DomainError:
        return None


def actor(request, db, id, mutation=False):
    user = optional_host(request, db)
    role, pid = principal(db, id, user, request.cookies.get(f"lectern_audience_{id}"))
    if mutation and role == "host":
        host(request, db, True)
    return role, pid


app = FastAPI(title="Lectern API", version="0.1.0", lifespan=lifespan)


@app.exception_handler(DomainError)
async def domain_error(request, error):
    return JSONResponse({"code": error.code}, status_code=error.status)


@app.middleware("http")
async def origin_guard(request, call_next):
    if (
        request.method not in ("GET", "HEAD", "OPTIONS")
        and request.headers.get("origin")
        and request.headers["origin"] not in ORIGINS
    ):
        return JSONResponse({"code": "ORIGIN_REJECTED"}, status_code=403)
    return await call_next(request)


@app.get("/api/v1/health")
def health():
    with Session() as db:
        db.execute(select(1))
    return {"status": "ok"}


@app.post("/api/v1/auth/login")
def login(data: Login, request: Request):
    throttle(("login", request.client.host), 10)
    with Session.begin() as db:
        user = db.scalar(select(User).where(User.username == data.username))
        try:
            if not user:
                PasswordHasher().verify(
                    PasswordHasher().hash("dummy-password"), data.password
                )
                raise VerificationError("invalid")
            PasswordHasher().verify(user.password_hash, data.password)
        except VerificationError:
            raise DomainError("INVALID_CREDENTIALS", 401)
        token = secrets.token_urlsafe(32)
        csrf = secrets.token_urlsafe(24)
        db.add(
            Credential(
                token_hash=digest(token),
                user_id=user.id,
                expires_at=datetime.now(timezone.utc) + timedelta(days=7),
                csrf=csrf,
            )
        )
    response = JSONResponse({"username": user.username, "csrf": csrf})
    response.set_cookie(
        "lectern_host",
        token,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="strict",
        max_age=604800,
        path="/",
    )
    return response


@app.get("/api/v1/auth/me")
def me(request: Request):
    with Session() as db:
        id = host(request, db)
        c = db.get(Credential, digest(request.cookies["lectern_host"]))
        return {"username": db.get(User, id).username, "csrf": c.csrf}


@app.post("/api/v1/auth/logout")
def logout(request: Request):
    with Session.begin() as db:
        host(request, db, True)
        db.delete(db.get(Credential, digest(request.cookies["lectern_host"])))
    response = JSONResponse({"ok": True})
    response.delete_cookie("lectern_host", path="/")
    return response


@app.get("/api/v1/sessions")
def list_rooms(request: Request):
    with Session() as db:
        user = host(request, db)
        return [
            {"id": r.id, "title": r.title, "code": r.code, "status": r.state["status"]}
            for r in db.scalars(
                select(Classroom)
                .where(Classroom.owner_id == user)
                .order_by(Classroom.created_at.desc())
            )
        ]


@app.post("/api/v1/sessions", status_code=201)
def create_room(data: CreateClassroom, request: Request):
    with Session.begin() as db:
        user = host(request, db, True)
        try:
            r = new_room(db, user, data)
        except ValueError as e:
            raise DomainError(str(e))
        return {"id": r.id, "code": r.code}


@app.get("/api/v1/join/{code}")
def lobby(code: str):
    with Session() as db:
        r = db.scalar(select(Classroom).where(Classroom.code == code.upper()))
        if not r or r.state["status"] == "ended":
            raise DomainError("NOT_FOUND", 404)
        return {
            "id": r.id,
            "title": r.title,
            "identityMode": r.identity_mode,
            "navigationPolicy": r.state["navigationPolicy"],
            "presentation": r.state["presentation"],
        }


@app.post("/api/v1/join")
def join(data: Join, request: Request):
    throttle(("join", request.client.host), 30)
    with Session.begin() as db:
        r = db.scalar(
            select(Classroom)
            .where(Classroom.code == data.code.upper())
            .with_for_update()
        )
        if not r or r.state["status"] == "ended":
            raise DomainError("NOT_FOUND", 404)
        if r.identity_mode == "nickname" and not (
            data.nickname and data.nickname.strip()
        ):
            raise DomainError("NICKNAME_REQUIRED")
        old = db.scalar(
            select(Participant).where(
                Participant.session_id == r.id,
                Participant.token_hash
                == digest(request.cookies.get(f"lectern_audience_{r.id}", "")),
            )
        )
        if old:
            return {"id": r.id, "participantId": old.id}
        token = secrets.token_urlsafe(32)
        p = Participant(
            session_id=r.id,
            token_hash=digest(token),
            nickname=data.nickname.strip() if data.nickname else None,
        )
        db.add(p)
        db.flush()
        pid = p.id
        id = r.id
    response = JSONResponse({"id": id, "participantId": pid})
    response.set_cookie(
        f"lectern_audience_{id}",
        token,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="strict",
        max_age=604800,
        path="/",
    )
    return response


@app.get("/api/v1/sessions/{id}")
def get_room(id: str, request: Request):
    with Session() as db:
        role, pid = actor(request, db, id)
    return {"role": role, **snapshot(id, role, pid)}


@app.post("/api/v1/sessions/{id}/ws-tickets")
def ticket(id: str, request: Request):
    with Session.begin() as db:
        role, pid = actor(request, db, id, True)
        token = secrets.token_urlsafe(32)
        db.add(
            Ticket(
                token_hash=digest(token),
                session_id=id,
                principal_id=pid,
                role=role,
                expires_at=datetime.now(timezone.utc) + timedelta(seconds=30),
                credential_hash=digest(request.cookies["lectern_host"])
                if role == "host"
                else None,
            )
        )
    return {"ticket": token, "path": f"/ws/v1/sessions/{id}"}


@app.post("/api/v1/sessions/{id}/commands")
def http_command(id: str, request: Request, message: dict):
    with Session() as db:
        role, pid = actor(request, db, id, True)
    throttle(("command", id, pid), 120)
    return command(id, role, pid, message)


@app.post("/api/v1/sessions/{id}/questions", status_code=201)
def create_question(id: str, data: PollDefinition, request: Request):
    with Session.begin() as db:
        user = host(request, db, True)
        owned(db, id, user)
        room = db.scalar(select(Classroom).where(Classroom.id == id).with_for_update())
        if room.state["status"] == "ended":
            raise DomainError("SESSION_ENDED", 409)
        run = QuestionRun(
            session_id=id, definition=data.model_dump(), visibility=data.visibility
        )
        db.add(run)
        db.flush()
        publish(db, room, state_of(room))
        return {"id": run.id}


@app.get("/api/v1/sessions/{id}/qa")
def qa(id: str, request: Request):
    with Session() as db:
        role, pid = actor(request, db, id)
        boards = db.scalars(
            select(Board)
            .where(Board.session_id == id)
            .order_by(Board.is_main.desc(), Board.id)
        ).all()
        out = []
        for b in boards:
            query = select(Question).where(Question.board_id == b.id)
            if role != "host":
                query = query.where(Question.status.in_(["visible", "answered"]))
            items = []
            for q in db.scalars(query):
                p = db.get(Participant, q.participant_id) if q.participant_id else None
                votes = db.scalar(
                    select(func.count())
                    .select_from(Vote)
                    .where(Vote.question_id == q.id)
                )
                items.append(
                    {
                        "id": q.id,
                        "text": q.text,
                        "status": q.status,
                        "highlighted": q.highlighted,
                        "name": None if q.anonymous or not p else p.nickname,
                        "fromHistory": q.source_ref is not None,
                        "votes": votes,
                        "mine": q.participant_id == pid,
                        "voted": db.get(Vote, (q.id, pid)) is not None,
                    }
                )
            out.append(
                {
                    "id": b.id,
                    "title": b.title,
                    "isMain": b.is_main,
                    "isOpen": b.is_open,
                    "moderation": b.moderation,
                    "questions": items,
                }
            )
        return out


@app.post("/api/v1/sessions/{id}/qa-boards", status_code=201)
def add_board(id: str, request: Request, data: dict):
    title = data.get("title")
    if not isinstance(title, str) or not title.strip() or len(title) > 200:
        raise DomainError("INVALID_TITLE")
    with Session.begin() as db:
        owned(db, id, host(request, db, True))
        room = db.scalar(select(Classroom).where(Classroom.id == id).with_for_update())
        if room.state["status"] == "ended":
            raise DomainError("SESSION_ENDED", 409)
        b = Board(session_id=id, title=title, moderation=bool(data.get("moderation")))
        db.add(b)
        db.flush()
        publish(db, room, state_of(room))
        return {"id": b.id}


def consume_ticket(id, token):
    with Session.begin() as db:
        t = db.scalar(
            select(Ticket)
            .where(Ticket.token_hash == digest(token), Ticket.session_id == id)
            .with_for_update()
        )
        if not t or t.expires_at <= datetime.now(timezone.utc):
            raise DomainError("INVALID_TICKET", 401)
        value = (t.role, t.principal_id, t.credential_hash)
        db.delete(t)
        return value


def valid_identity(id, role, pid, credential):
    with Session() as db:
        if role == "host":
            c = db.get(Credential, credential)
            return bool(
                c and c.user_id == pid and c.expires_at > datetime.now(timezone.utc)
            )
        p = db.get(Participant, pid)
        return bool(p and p.session_id == id)


@app.websocket("/ws/v1/sessions/{id}")
async def websocket(id: str, ws: WebSocket):
    if ws.headers.get("origin") and ws.headers["origin"] not in ORIGINS:
        await ws.close(code=4403)
        return
    try:
        role, pid, credential = await run_in_threadpool(
            consume_ticket, id, ws.query_params.get("ticket", "")
        )
    except DomainError:
        await ws.close(code=4401)
        return
    if not await run_in_threadpool(valid_identity, id, role, pid, credential):
        await ws.close(code=4401)
        return
    await ws.accept()
    send_lock = asyncio.Lock()

    async def send(typ, payload, version, command_id=None):
        await ws.send_json(
            {
                "protocol": 1,
                "type": typ,
                "sessionId": id,
                "version": version,
                "serverTime": datetime.now(timezone.utc).isoformat(),
                "payload": payload,
                **({"commandId": command_id} if command_id else {}),
            }
        )

    # Subscribe before reading: a commit during initial sync cannot be lost.
    with notifier.subscribe(id) as wake:
        try:
            seen = int(ws.query_params.get("lastVersion", "-1"))
        except ValueError:
            seen = -1

        async def synchronize():
            nonlocal seen
            while True:
                replay = await run_in_threadpool(event_updates, id, seen, role, pid)
                async with send_lock:
                    if replay is None:
                        snap = await run_in_threadpool(snapshot, id, role, pid)
                        seen = snap["state"]["version"]
                        await send("session.snapshot", snap, seen)
                        return
                    events, current = replay
                    for version, payload in events:
                        await send("session.state", payload, version)
                        seen = version
                    if seen >= current:
                        return

        async def updates():
            revalidate_at = time.monotonic() + IDENTITY_REVALIDATE_SECONDS
            while True:
                timeout = max(0, revalidate_at - time.monotonic())
                try:
                    await asyncio.wait_for(wake.wait(), timeout)
                    wake.clear()
                    await synchronize()
                except asyncio.TimeoutError:
                    if not await run_in_threadpool(
                        valid_identity, id, role, pid, credential
                    ):
                        await ws.close(code=4401)
                        return
                    revalidate_at = time.monotonic() + IDENTITY_REVALIDATE_SECONDS

        async def receive():
            import json

            while True:
                raw = await ws.receive_text()
                if not await run_in_threadpool(
                    valid_identity, id, role, pid, credential
                ):
                    await ws.close(code=4401)
                    return
                if len(raw) > 65536:
                    await ws.close(code=4409)
                    return
                m = None
                # Own-connection acknowledgements precede commit wakeups.
                async with send_lock:
                    try:
                        m = json.loads(raw)
                        if not isinstance(m, dict):
                            raise DomainError("INVALID_COMMAND")
                        throttle(("command", id, pid), 120)
                        result = await run_in_threadpool(command, id, role, pid, m)
                        await send(
                            "command.ack", result, result["version"], m.get("commandId")
                        )
                    except DomainError as e:
                        snap = await run_in_threadpool(snapshot, id, role, pid)
                        await send(
                            "command.rejected",
                            {"code": e.code, "snapshot": snap},
                            snap["state"]["version"],
                            m.get("commandId") if isinstance(m, dict) else None,
                        )
                    except (ValueError, TypeError):
                        await send(
                            "command.rejected", {"code": "INVALID_COMMAND"}, seen
                        )

        tasks = []
        try:
            resuming = seen >= 0
            await synchronize()
            if resuming:
                await send("session.ready", {}, seen)
            tasks = [asyncio.create_task(updates()), asyncio.create_task(receive())]
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
        except (WebSocketDisconnect, asyncio.CancelledError):
            pass
        finally:
            for task in tasks:
                task.cancel()
            with CancelScope(shield=True):
                await asyncio.gather(*tasks, return_exceptions=True)


from .author_routes import install as install_authoring

install_authoring(app, host)

from .history import install as install_history

install_history(app, host)
