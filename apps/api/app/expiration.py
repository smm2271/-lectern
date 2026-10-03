"""One deadline-driven task per API process, independent of connected clients."""

import asyncio
import logging
from datetime import datetime, timezone

from fastapi.concurrency import run_in_threadpool
from sqlalchemy import func, select

from .db import Session
from .models import Classroom, QuestionRun
from .notifier import DEADLINES, notifier
from .services import publish, state_of

logger = logging.getLogger(__name__)


def expire_due():
    now = datetime.now(timezone.utc)
    with Session() as db:
        session_ids = db.scalars(
            select(QuestionRun.session_id)
            .join(Classroom, Classroom.id == QuestionRun.session_id)
            .where(
                QuestionRun.status == "open",
                QuestionRun.deadline_at <= now,
                Classroom.state["status"].as_string() != "ended",
            )
            .distinct()
        ).all()
    for session_id in session_ids:
        with Session.begin() as db:
            room = db.scalar(
                select(Classroom).where(Classroom.id == session_id).with_for_update()
            )
            if not room or room.state["status"] == "ended":
                continue
            runs = db.scalars(
                select(QuestionRun).where(
                    QuestionRun.session_id == session_id,
                    QuestionRun.status == "open",
                    QuestionRun.deadline_at <= now,
                )
            ).all()
            if runs:
                for run in runs:
                    run.status = "closed"
                publish(db, room, state_of(room))
    with Session() as db:
        return db.scalar(
            select(func.min(QuestionRun.deadline_at))
            .join(Classroom, Classroom.id == QuestionRun.session_id)
            .where(
                QuestionRun.status == "open",
                QuestionRun.deadline_at.is_not(None),
                Classroom.state["status"].as_string() != "ended",
            )
        )


async def expiration_loop():
    with notifier.subscribe(DEADLINES) as wake:
        while True:
            wake.clear()
            try:
                deadline = await run_in_threadpool(expire_due)
                timeout = (
                    max(0, (deadline - datetime.now(timezone.utc)).total_seconds())
                    if deadline
                    else None
                )
                await asyncio.wait_for(wake.wait(), timeout=timeout)
            except asyncio.TimeoutError:
                continue
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Question expiration failed; retrying in five seconds")
                await asyncio.sleep(5)
