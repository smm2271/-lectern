"""Process-local, commit-only wakeups. Database Events remain authoritative."""

import asyncio
import threading
from contextlib import contextmanager

from sqlalchemy import event

from .db import Session


class SessionNotifier:
    def __init__(self):
        self._lock = threading.Lock()
        self._listeners = {}

    @contextmanager
    def subscribe(self, session_id):
        listener = (asyncio.get_running_loop(), asyncio.Event())
        with self._lock:
            self._listeners.setdefault(session_id, set()).add(listener)
        try:
            yield listener[1]
        finally:
            with self._lock:
                listeners = self._listeners[session_id]
                listeners.discard(listener)
                if not listeners:
                    del self._listeners[session_id]

    def notify(self, session_id):
        with self._lock:
            listeners = tuple(self._listeners.get(session_id, ()))
        for loop, wake in listeners:
            try:
                loop.call_soon_threadsafe(wake.set)
            except RuntimeError:
                pass  # The owning connection/loop is already closing.


notifier = SessionNotifier()
DEADLINES = "@question-deadlines"


@event.listens_for(Session.class_, "after_commit")
def committed(db):
    for session_id in db.info.pop("published_sessions", ()):
        notifier.notify(session_id)
    if db.info.pop("deadlines_changed", False):
        notifier.notify(DEADLINES)


@event.listens_for(Session.class_, "after_rollback")
def rolled_back(db):
    db.info.pop("published_sessions", None)
    db.info.pop("deadlines_changed", None)
