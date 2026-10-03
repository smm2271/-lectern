import copy, hashlib, json, secrets
from datetime import datetime, timezone, timedelta
from sqlalchemy import select, func
from .db import Session
from .models import (
    Classroom,
    Participant,
    Command,
    Event,
    QuestionRun,
    Response,
    Board,
    Question,
    Vote,
    uid,
)
from pydantic import ValidationError
from .activities import public_tools
from .authoring import playback_document
from .notifier import notifier  # Installs transaction hooks for every publish caller.
from .domain import (
    DomainError,
    navigation,
    initial_state,
    effective_timer,
    CommandEnvelope,
)


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def owned(db, id, user):
    room = db.get(Classroom, id)
    if not room or room.owner_id != user:
        raise DomainError("NOT_FOUND", 404)
    return room


def principal(db, id, user, token):
    room = db.get(Classroom, id)
    if not room:
        raise DomainError("NOT_FOUND", 404)
    if user and room.owner_id == user:
        return ("host", user)
    p = db.scalar(
        select(Participant).where(
            Participant.session_id == id, Participant.token_hash == digest(token or "")
        )
    )
    if p:
        return ("audience", p.id)
    raise DomainError("FORBIDDEN", 403)


def state_of(room):
    state = copy.deepcopy(room.state)
    state["version"] = room.version
    state["timer"] = effective_timer(state["timer"])
    return state


def publish(db, room, state):
    room.version += 1
    state["version"] = room.version
    room.state = state
    deadlines_changed = (
        any(isinstance(item, QuestionRun) for item in db.new | db.dirty | db.deleted)
        or state["status"] == "ended"
    )
    db.flush()
    runs = load_runs(db, room.id)
    db.add(
        Event(
            session_id=room.id,
            sequence=room.version,
            payload={
                "type": "session.state",
                "payload": public_tools(state),
                "runs": runs,
                "metadata": {
                    "title": room.title,
                    "code": room.code,
                    "identityMode": room.identity_mode,
                    "manifest": room.manifest,
                    "nativeDocument": bool(room.native_document),
                },
            },
        )
    )
    db.info.setdefault("published_sessions", set()).add(room.id)
    if deadlines_changed:
        db.info["deadlines_changed"] = True


def new_room(db, user, data):
    manifest = data.manifest.checked() if data.manifest else None
    native = None
    if data.presentationId:
        from .authoring import owned_presentation, revision, native_manifest

        p = owned_presentation(db, data.presentationId, user)
        rev = revision(db, p, data.revision)
        native = copy.deepcopy(rev.document)
        manifest = native_manifest(p.id, rev.number, native)
    id = uid()
    code = secrets.token_hex(3).upper()
    room = Classroom(
        id=id,
        owner_id=user,
        title=data.title,
        code=code,
        identity_mode=data.identityMode,
        manifest=manifest,
        native_document=native,
        version=0,
        state=initial_state(id, manifest),
    )
    db.add(room)
    db.flush()
    db.add(Board(session_id=id, title="主要問答板", is_main=True))
    if native:
        from .domain import PollDefinition

        for slide in native["slides"]:
            for question in slide.get("questions", []):
                definition = PollDefinition.model_validate(question).model_dump()
                db.add(
                    QuestionRun(
                        session_id=id,
                        definition=definition,
                        visibility=definition["visibility"],
                    )
                )
    return room


def load_runs(db, session_id):
    runs = db.scalars(
        select(QuestionRun)
        .where(QuestionRun.session_id == session_id)
        .order_by(QuestionRun.id)
    ).all()
    answers = {run.id: [] for run in runs}
    if runs:
        for response in db.scalars(
            select(Response).where(Response.run_id.in_(answers))
        ):
            answers[response.run_id].append(
                {"participantId": response.participant_id, "answer": response.answer}
            )
    from .activities import aggregate

    return [
        {
            "id": run.id,
            "definition": run.definition,
            "status": run.status,
            "visibility": run.visibility,
            "revealed": run.revealed,
            "deadlineAt": run.deadline_at.isoformat() if run.deadline_at else None,
            "results": aggregate(
                run.definition, [row["answer"] for row in answers[run.id]]
            ),
            "answers": {row["participantId"]: row["answer"] for row in answers[run.id]},
        }
        for run in runs
    ]


def run_projection(run, role, participant=None):
    definition = copy.deepcopy(run["definition"])
    show = (
        role == "host"
        or (run["visibility"] == "live")
        or (run["visibility"] == "after_close" and run["status"] == "closed")
        or (run["visibility"] == "manual" and run["revealed"])
    )
    closed = run["status"] == "closed"
    definition.pop("visibility", None)
    if role != "host" and not (closed and show):
        definition.pop("correctAnswer", None)
        definition.pop("explanation", None)
    result = {
        "id": run["id"],
        "definition": definition,
        "status": run["status"],
        "visibility": run["visibility"],
        "revealed": run["revealed"],
        "deadlineAt": run["deadlineAt"],
    }
    if show:
        result["results"] = run["results"]
    if participant:
        result["myAnswer"] = run["answers"].get(participant)
    return result


def snapshot(id, role, pid):
    with Session() as db:
        # All projections must describe the same committed PostgreSQL version.
        if db.get_bind().dialect.name == "postgresql":
            db.connection(execution_options={"isolation_level": "REPEATABLE READ"})
        room = db.get(Classroom, id)
        if not room:
            raise DomainError("NOT_FOUND", 404)
        return {
            "state": public_tools(state_of(room)),
            "title": room.title,
            "code": room.code if role == "host" else None,
            "identityMode": room.identity_mode,
            "manifest": room.manifest,
            "nativeDocument": playback_document(room.native_document),
            "runs": [
                run_projection(r, role, pid if role == "audience" else None)
                for r in load_runs(db, id)
            ],
        }


def event_updates(id, seen, role, pid, limit=128):
    """Bounded ordered replay; missing/legacy events require a fresh snapshot."""
    with Session() as db:
        version = db.scalar(select(Classroom.version).where(Classroom.id == id))
        if version is None:
            raise DomainError("NOT_FOUND", 404)
        if seen < 0 or seen > version:
            return None
        events = db.scalars(
            select(Event)
            .where(
                Event.session_id == id, Event.sequence > seen, Event.sequence <= version
            )
            .order_by(Event.sequence)
            .limit(limit)
        ).all()
        expected = seen + 1
        updates = []
        for item in events:
            if (
                item.sequence != expected
                or "runs" not in item.payload
                or "metadata" not in item.payload
            ):
                return None
            updates.append(
                (
                    item.sequence,
                    {
                        **item.payload["metadata"],
                        "code": item.payload["metadata"]["code"]
                        if role == "host"
                        else None,
                        "state": item.payload["payload"],
                        "runs": [
                            run_projection(
                                run, role, pid if role == "audience" else None
                            )
                            for run in item.payload["runs"]
                        ],
                    },
                )
            )
            expected += 1
        if expected <= version and len(events) < limit:
            return None
        return updates, version


def command(id, role, pid, message):
    try:
        message = CommandEnvelope.model_validate(message).model_dump(exclude_none=True)
    except ValidationError:
        raise DomainError("INVALID_COMMAND")
    if message.get("sessionId", id) != id:
        raise DomainError("INVALID_SESSION")
    typ = message["type"]
    payload = message["payload"]
    audience = {"response.submit", "qa.submit", "qa.vote"}
    if typ == "chat.send":
        audience = audience | {"chat.send"} if role != "host" else audience
    if (role != "host" and typ not in audience) or (role == "host" and typ in audience):
        raise DomainError("FORBIDDEN", 403)
    hashed = digest(json.dumps(message, sort_keys=True))
    with Session.begin() as db:
        room = db.scalar(select(Classroom).where(Classroom.id == id).with_for_update())
        if not room:
            raise DomainError("NOT_FOUND", 404)
        if role == "host" and room.owner_id != pid:
            raise DomainError("FORBIDDEN", 403)
        if role == "audience":
            p = db.get(Participant, pid)
            if not p or p.session_id != id:
                raise DomainError("FORBIDDEN", 403)
        old = db.scalar(
            select(Command).where(
                Command.session_id == id,
                Command.principal_id == pid,
                Command.command_id == message["commandId"],
            )
        )
        if old:
            if old.payload_hash != hashed:
                raise DomainError("COMMAND_ID_REUSED", 409)
            return old.result
        state = state_of(room)
        if state["status"] == "ended":
            raise DomainError("SESSION_ENDED", 409)
        relative = {
            "presentation.next",
            "presentation.previous",
            "chat.send",
            "drawing.commit",
        }
        if (
            role == "host"
            and typ not in relative
            and message.get("baseVersion") != room.version
        ):
            raise DomainError("VERSION_CONFLICT", 409)
        if typ.startswith("presentation."):
            if typ == "presentation.set_policy":
                policy = payload.get("policy")
                if policy not in ("LOCKED", "FREE", "PROGRESSIVE"):
                    raise DomainError("INVALID_POLICY")
                state["navigationPolicy"] = policy
            else:
                if not room.manifest:
                    raise DomainError("NO_PRESENTATION")
                state["presentation"] = navigation(
                    room.manifest,
                    state["presentation"],
                    {**payload, "type": typ.split(".")[1]},
                )
        elif typ == "session.end":
            state["status"] = "ended"
        elif typ.startswith("timer."):
            timer = effective_timer(state["timer"])
            action = typ.split(".")[1]
            now = datetime.now(timezone.utc)
            if action == "start":
                duration = payload.get("durationMs")
                if (
                    isinstance(duration, bool)
                    or not isinstance(duration, int)
                    or not 1000 <= duration <= 86400000
                ):
                    raise DomainError("INVALID_DURATION")
                timer = {
                    "status": "running",
                    "remainingMs": duration,
                    "deadlineAt": (now + timedelta(milliseconds=duration)).isoformat(),
                }
            elif action == "pause":
                if timer["status"] != "running":
                    raise DomainError("INVALID_TIMER_STATE")
                timer.update(status="paused", deadlineAt=None)
            elif action == "resume":
                if timer["status"] != "paused":
                    raise DomainError("INVALID_TIMER_STATE")
                timer.update(
                    status="running",
                    deadlineAt=(
                        now + timedelta(milliseconds=timer["remainingMs"])
                    ).isoformat(),
                )
            elif action == "reset":
                timer = {"status": "idle", "remainingMs": 0, "deadlineAt": None}
            else:
                raise DomainError("INVALID_COMMAND")
            state["timer"] = timer
        elif typ in ("tool.offer", "tool.force"):
            kind = payload.get("type")
            instance = payload.get("instanceId")
            if kind not in (
                "timer",
                "question",
                "qa",
                "whiteboard",
                "chat",
            ) or not isinstance(instance, str):
                raise DomainError("INVALID_TOOL")
            if kind == "question":
                run = db.get(QuestionRun, instance)
                if not run or run.session_id != id:
                    raise DomainError("NOT_FOUND", 404)
            if kind == "qa":
                board = db.get(Board, instance)
                if not board or board.session_id != id:
                    raise DomainError("NOT_FOUND", 404)
            if kind == "whiteboard" and instance not in state.get("drawings", {}):
                raise DomainError("NOT_FOUND", 404)
            if kind == "chat" and instance != "chat":
                raise DomainError("INVALID_TOOL")
            view = {
                "instanceId": instance,
                "type": kind,
                "policy": "FORCE" if typ == "tool.force" else "OFFER",
            }
            if typ == "tool.force":
                state["tools"]["forced"] = view
            else:
                state["tools"]["offered"] = [
                    v for v in state["tools"]["offered"] if v["instanceId"] != instance
                ] + [view]
        elif typ == "tool.close":
            key = payload.get("instanceId")
            state["tools"]["offered"] = [
                v for v in state["tools"]["offered"] if v["instanceId"] != key
            ]
            if (
                state["tools"]["forced"]
                and state["tools"]["forced"]["instanceId"] == key
            ):
                state["tools"]["forced"] = None
        elif typ in ("question.open", "question.close", "question.reveal"):
            run = db.get(QuestionRun, payload.get("runId"))
            if not run or run.session_id != id:
                raise DomainError("NOT_FOUND", 404)
            if typ == "question.open":
                if run.status != "draft":
                    raise DomainError("INVALID_RUN_STATE")
                run.status = "open"
                seconds = run.definition.get("timeLimit")
                run.deadline_at = (
                    datetime.now(timezone.utc) + timedelta(seconds=seconds)
                    if seconds
                    else None
                )
            elif typ == "question.close":
                if run.status != "open":
                    raise DomainError("INVALID_RUN_STATE")
                run.status = "closed"
            else:
                if run.status != "closed":
                    raise DomainError("INVALID_RUN_STATE")
                run.revealed = True
        elif typ == "response.submit":
            run = db.get(QuestionRun, payload.get("runId"))
            option = payload.get("option")
            if not run or run.session_id != id:
                raise DomainError("NOT_FOUND", 404)
            if run.status != "open" or (
                run.deadline_at and run.deadline_at <= datetime.now(timezone.utc)
            ):
                raise DomainError("QUESTION_CLOSED", 409)
            from .activities import answer_checked

            answer = answer_checked(
                run.definition, payload.get("answer", {"option": option})
            )
            old_response = db.scalar(
                select(Response).where(
                    Response.run_id == run.id, Response.participant_id == pid
                )
            )
            if old_response:
                old_response.answer = answer
            else:
                db.add(Response(run_id=run.id, participant_id=pid, answer=answer))
        elif typ == "qa.submit":
            board = db.get(Board, payload.get("boardId"))
            text = payload.get("text")
            if not board or board.session_id != id:
                raise DomainError("NOT_FOUND", 404)
            if not board.is_open:
                raise DomainError("BOARD_CLOSED", 409)
            if not isinstance(text, str) or not text.strip() or len(text) > 2000:
                raise DomainError("INVALID_TEXT")
            db.add(
                Question(
                    board_id=board.id,
                    participant_id=pid,
                    text=text.strip(),
                    anonymous=bool(payload.get("anonymous", True)),
                    status="pending" if board.moderation else "visible",
                )
            )
        elif typ == "qa.vote":
            q = db.get(Question, payload.get("questionId"))
            board = db.get(Board, q.board_id) if q else None
            if (
                not board
                or board.session_id != id
                or q.status not in ("visible", "answered")
            ):
                raise DomainError("NOT_FOUND", 404)
            if q.participant_id == pid:
                raise DomainError("OWN_VOTE")
            existing = db.get(Vote, (q.id, pid))
            if existing:
                db.delete(existing)
            else:
                db.add(Vote(question_id=q.id, participant_id=pid))
        elif typ in ("qa.moderate", "qa.highlight"):
            q = db.get(Question, payload.get("questionId"))
            board = db.get(Board, q.board_id) if q else None
            if not board or board.session_id != id:
                raise DomainError("NOT_FOUND", 404)
            if typ == "qa.moderate":
                status = payload.get("status")
                if status not in ("visible", "answered", "archived", "rejected"):
                    raise DomainError("INVALID_STATUS")
                q.status = status
            else:
                for item in db.scalars(
                    select(Question).where(Question.board_id == board.id)
                ):
                    item.highlighted = item.id == q.id
        elif typ.startswith(("drawing.", "chat.")) or typ == "qa.configure":
            from .activities import activity_command

            activity_command(db, room, state, role, pid, typ, payload)
        else:
            raise DomainError("INVALID_COMMAND")
        publish(db, room, state)
        result = {"version": room.version, "state": public_tools(state)}
        db.add(
            Command(
                session_id=id,
                principal_id=pid,
                command_id=message["commandId"],
                payload_hash=hashed,
                result=result,
            )
        )
        return result
