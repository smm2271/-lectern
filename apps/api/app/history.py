"""Explicit history import creates new tool instances and records provenance."""

import copy
from sqlalchemy import select
from fastapi import Request
from .db import Session
from .models import Classroom, QuestionRun, Board, Question, uid
from .services import owned, publish, state_of
from .domain import DomainError


def install(app, host):
    def preview(db, target, source):
        runs = list(
            db.scalars(select(QuestionRun).where(QuestionRun.session_id == source.id))
        )
        boards = list(db.scalars(select(Board).where(Board.session_id == source.id)))
        compatible = bool(
            target.manifest
            and source.manifest
            and target.manifest["id"] == source.manifest["id"]
            and target.manifest["revision"] == source.manifest["revision"]
        )
        return {
            "sourceId": source.id,
            "sourceTitle": source.title,
            "sourceVersion": source.version,
            "targetVersion": target.version,
            "questions": len(runs),
            "qaBoards": len(boards),
            "drawings": len(source.state.get("drawings", {})),
            "positionCompatible": compatible,
            "hasPresentation": source.manifest is not None,
            "copiesResponses": False,
            "copiesParticipants": False,
            "copiesChat": False,
        }

    @app.post("/api/v1/sessions/{sid}/history/preview")
    def history_preview(sid: str, data: dict, request: Request):
        with Session() as db:
            owner = host(request, db, True)
            target = owned(db, sid, owner)
            source = owned(db, data.get("sourceId"), owner)
            if source.id == target.id:
                raise DomainError("SAME_SESSION")
            return preview(db, target, source)

    @app.post("/api/v1/sessions/{sid}/history/load")
    def history_load(sid: str, data: dict, request: Request):
        with Session.begin() as db:
            owner = host(request, db, True)
            ids = sorted([sid, str(data.get("sourceId"))])
            rows = list(
                db.scalars(
                    select(Classroom)
                    .where(Classroom.id.in_(ids))
                    .order_by(Classroom.id)
                    .with_for_update()
                )
            )
            target = next(
                (r for r in rows if r.id == sid and r.owner_id == owner), None
            )
            source = next(
                (
                    r
                    for r in rows
                    if r.id == data.get("sourceId") and r.owner_id == owner
                ),
                None,
            )
            if not target or not source:
                raise DomainError("NOT_FOUND", 404)
            if source.id == target.id:
                raise DomainError("SAME_SESSION")
            if target.state["status"] == "ended":
                raise DomainError("SESSION_ENDED", 409)
            if (
                data.get("baseVersion") != target.version
                or data.get("sourceVersion") != source.version
            ):
                raise DomainError("HISTORY_CHANGED", 409)
            options = data.get("selections", {})
            if not isinstance(options, dict) or any(
                k
                not in [
                    "questions",
                    "qaBoards",
                    "qaQuestions",
                    "drawings",
                    "presentation",
                    "position",
                    "settings",
                ]
                for k in options
            ):
                raise DomainError("INVALID_SELECTION")
            if options.get("qaQuestions") and not options.get("qaBoards"):
                raise DomainError("QA_BOARD_REQUIRED")
            state = state_of(target)
            counts = {}
            if options.get("presentation"):
                if state["presentation"] or db.scalar(
                    select(QuestionRun).where(
                        QuestionRun.session_id == sid, QuestionRun.status != "draft"
                    )
                ):
                    raise DomainError("PRESENTATION_ALREADY_LOADED", 409)
                target.manifest = copy.deepcopy(source.manifest)
                target.native_document = copy.deepcopy(source.native_document)
                state["presentation"] = (
                    {"slideId": source.manifest["slides"][0]["id"], "revealStep": 0}
                    if source.manifest
                    else None
                )
            if options.get("position"):
                if not preview(db, target, source)["positionCompatible"]:
                    raise DomainError("POSITION_MAPPING_REQUIRED", 409)
                state["presentation"] = copy.deepcopy(source.state["presentation"])
            if options.get("settings"):
                state["navigationPolicy"] = source.state["navigationPolicy"]
                state["timer"] = {
                    "status": "idle",
                    "remainingMs": 0,
                    "deadlineAt": None,
                }
            if options.get("questions"):
                runs = list(
                    db.scalars(
                        select(QuestionRun).where(QuestionRun.session_id == source.id)
                    )
                )
                for run in runs:
                    db.add(
                        QuestionRun(
                            session_id=sid,
                            definition=copy.deepcopy(run.definition),
                            visibility=run.visibility,
                        )
                    )
                counts["questions"] = len(runs)
            if options.get("qaBoards"):
                boards = list(
                    db.scalars(select(Board).where(Board.session_id == source.id))
                )
                for board in boards:
                    new_board = Board(
                        id=uid(),
                        session_id=sid,
                        title=board.title + "（歷史）",
                        is_main=False,
                        moderation=board.moderation,
                        is_open=True,
                    )
                    db.add(new_board)
                    db.flush()
                    if options.get("qaQuestions"):
                        for question in db.scalars(
                            select(Question).where(
                                Question.board_id == board.id,
                                Question.status.in_(["visible", "answered"]),
                            )
                        ):
                            db.add(
                                Question(
                                    board_id=new_board.id,
                                    participant_id=None,
                                    text=question.text,
                                    anonymous=True,
                                    status=question.status,
                                    source_ref={
                                        "sessionId": source.id,
                                        "questionId": question.id,
                                    },
                                )
                            )
                counts["qaBoards"] = len(boards)
            if options.get("drawings"):
                drawings = state.setdefault("drawings", {})
                if len(drawings) + len(source.state.get("drawings", {})) > 30:
                    raise DomainError("BOARD_LIMIT")
                for board in source.state.get("drawings", {}).values():
                    bid = uid()
                    new = copy.deepcopy(board)
                    new.update(id=bid, history=[], redo=[])
                    if (
                        new.get("slideId")
                        and not preview(db, target, source)["positionCompatible"]
                    ):
                        raise DomainError("POSITION_MAPPING_REQUIRED", 409)
                    drawings[bid] = new
                counts["drawings"] = len(source.state.get("drawings", {}))
            state.setdefault("imports", []).append(
                {
                    "id": uid(),
                    "sourceId": source.id,
                    "sourceTitle": source.title,
                    "sourceVersion": source.version,
                    "selections": options,
                    "counts": counts,
                }
            )
            publish(db, target, state)
            return {
                "version": target.version,
                "counts": counts,
                "provenance": state["imports"][-1],
            }
