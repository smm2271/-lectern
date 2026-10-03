import asyncio
import time
from unittest.mock import patch

import pytest
from app.db import Session, engine
from app.models import Classroom, Event, Participant, QuestionRun
from app.notifier import SessionNotifier
from app.services import command, event_updates, publish, snapshot, state_of
from sqlalchemy import event, select
from starlette.websockets import WebSocketDisconnect
from test_classroom import audience, msg, send


def ticket(client, room):
    return client.post(f"/api/v1/sessions/{room['id']}/ws-tickets").json()["ticket"]


def path(room, token, version=None):
    return f"/ws/v1/sessions/{room['id']}?ticket={token}" + (
        f"&lastVersion={version}" if version is not None else ""
    )


def test_idle_connections_do_not_poll_and_http_commit_pushes(host, room):
    from app import main

    with (
        patch.object(main, "snapshot", wraps=main.snapshot) as snapshots,
        patch.object(main, "valid_identity", wraps=main.valid_identity) as identities,
        host.websocket_connect(path(room, ticket(host, room))) as first,
        host.websocket_connect(path(room, ticket(host, room))) as second,
    ):
        assert first.receive_json()["type"] == "session.snapshot"
        assert second.receive_json()["type"] == "session.snapshot"
        baseline = (snapshots.call_count, identities.call_count)
        idle_queries = []

        def count_idle(conn, cursor, statement, parameters, context, executemany):
            idle_queries.append(statement)

        event.listen(engine, "before_cursor_execute", count_idle)
        try:
            time.sleep(0.5)
        finally:
            event.remove(engine, "before_cursor_execute", count_idle)
        assert idle_queries == []
        assert (snapshots.call_count, identities.call_count) == baseline
        send(host, room, msg("presentation.next"))
        for ws in (first, second):
            update = ws.receive_json()
            assert update["type"] == "session.state"
            assert update["version"] == 1
            assert update["payload"]["state"]["presentation"]["revealStep"] == 1
        assert snapshots.call_count == baseline[0]
    from app.notifier import notifier

    assert room["id"] not in notifier._listeners


def test_notifications_only_after_commit_and_no_lost_wakeup(room):
    async def scenario():
        n = SessionNotifier()
        with n.subscribe(room["id"]) as wake:
            n.notify(room["id"])
            await asyncio.wait_for(wake.wait(), 1)
        assert not n._listeners

    asyncio.run(scenario())
    with patch("app.notifier.notifier.notify") as notify:
        with pytest.raises(RuntimeError), Session.begin() as db:
            r = db.get(Classroom, room["id"])
            publish(db, r, state_of(r))
            raise RuntimeError("abort")
        notify.assert_not_called()
        command(room["id"], "host", "teacher-id", msg("presentation.next"))
        notify.assert_called_once_with(room["id"])


def test_ordered_bounded_replay_and_gap_snapshot(host, room):
    for _ in range(3):
        send(host, room, msg("presentation.next"))
    updates, version = event_updates(room["id"], 0, "host", "teacher-id", limit=2)
    assert version == 3
    assert [v for v, _ in updates] == [1, 2]
    with host.websocket_connect(path(room, ticket(host, room), 1)) as ws:
        assert [ws.receive_json()["version"] for _ in range(2)] == [2, 3]
        assert ws.receive_json()["type"] == "session.ready"
    with Session.begin() as db:
        db.delete(
            db.scalar(
                select(Event).where(Event.session_id == room["id"], Event.sequence == 2)
            )
        )
    with host.websocket_connect(path(room, ticket(host, room), 1)) as ws:
        restored = ws.receive_json()
        assert restored["type"] == "session.snapshot"
        assert restored["version"] == 3
    assert event_updates(room["id"], 4, "host", "teacher-id") is None
    with Session.begin() as db:
        legacy = db.scalar(
            select(Event).where(Event.session_id == room["id"], Event.sequence == 3)
        )
        legacy.payload = {"type": "session.state", "payload": legacy.payload["payload"]}
    assert event_updates(room["id"], 2, "host", "teacher-id") is None


def test_event_projection_preserves_answer_privacy(host, room):
    a, b = audience(room), audience(room)
    run = host.post(
        f"/api/v1/sessions/{room['id']}/questions",
        json={
            "prompt": "private",
            "options": ["a", "b"],
            "correctAnswer": 1,
            "visibility": "manual",
        },
    ).json()["id"]
    send(host, room, msg("question.open", {"runId": run}, 1))
    send(a, room, msg("response.submit", {"runId": run, "option": 0}))
    send(b, room, msg("response.submit", {"runId": run, "option": 1}))
    pid = a.get(f"/api/v1/sessions/{room['id']}").json()["runs"][0]["myAnswer"]
    assert pid == {"option": 0}
    with Session() as db:
        people = db.scalars(
            select(Participant).where(Participant.session_id == room["id"])
        ).all()
        aid = people[0].id
    projected = event_updates(room["id"], 3, "audience", aid)[0][0][1]["runs"][0]
    assert projected["myAnswer"] == {"option": 0}
    assert "answers" not in projected and "results" not in projected
    assert "correctAnswer" not in projected["definition"]
    host_view = event_updates(room["id"], 3, "host", "teacher-id")[0][0][1]["runs"][0]
    assert host_view["results"]["counts"] == [1, 1]
    assert "answers" not in host_view


def test_snapshot_bulk_load_query_count_is_constant(host, room):
    for i in range(8):
        host.post(
            f"/api/v1/sessions/{room['id']}/questions",
            json={"prompt": str(i), "options": ["a", "b"]},
        )
    queries = []

    def count(conn, cursor, statement, parameters, context, executemany):
        queries.append(statement)

    event.listen(engine, "before_cursor_execute", count)
    try:
        assert len(snapshot(room["id"], "audience", "nobody")["runs"]) == 8
    finally:
        event.remove(engine, "before_cursor_execute", count)
    assert len(queries) == 3  # Classroom, all runs, all responses.
    assert not any(
        "FOR UPDATE" in query or query.startswith("UPDATE") for query in queries
    )


def test_deadline_closes_and_publishes_without_readers(host, room):
    run = host.post(
        f"/api/v1/sessions/{room['id']}/questions",
        json={
            "prompt": "deadline",
            "options": ["a", "b"],
            "timeLimit": 1,
            "visibility": "after_close",
            "correctAnswer": 1,
        },
    ).json()["id"]
    with host.websocket_connect(path(room, ticket(host, room))) as ws:
        ws.receive_json()
        send(host, room, msg("question.open", {"runId": run}, 1))
        assert ws.receive_json()["payload"]["runs"][0]["status"] == "open"
        expired = ws.receive_json()
        assert expired["payload"]["runs"][0]["status"] == "closed"
        assert expired["version"] == 3
    with Session() as db:
        assert db.get(QuestionRun, run).status == "closed"
    a = audience(room)
    assert (
        send(a, room, msg("response.submit", {"runId": run, "option": 1})).status_code
        == 409
    )


def test_low_frequency_revalidation_revokes_idle_host(host, room, monkeypatch):
    monkeypatch.setattr("app.main.IDENTITY_REVALIDATE_SECONDS", 0.1)
    with host.websocket_connect(path(room, ticket(host, room))) as ws:
        ws.receive_json()
        host.post("/api/v1/auth/logout")
        with pytest.raises(WebSocketDisconnect) as error:
            ws.receive_json()
        assert error.value.code == 4401


def test_revoked_host_cannot_mutate_before_periodic_check(host, room):
    with host.websocket_connect(path(room, ticket(host, room))) as ws:
        ws.receive_json()
        host.post("/api/v1/auth/logout")
        ws.send_json(msg("presentation.next"))
        with pytest.raises(WebSocketDisconnect) as error:
            ws.receive_json()
        assert error.value.code == 4401
    with Session() as db:
        assert db.get(Classroom, room["id"]).version == 0


def test_deadline_rejects_answers_even_before_expiration_job(host, room):
    from datetime import datetime, timedelta, timezone

    run = host.post(
        f"/api/v1/sessions/{room['id']}/questions",
        json={"prompt": "expired", "options": ["a", "b"]},
    ).json()["id"]
    with Session.begin() as db:
        item = db.get(QuestionRun, run)
        item.status = "open"
        item.deadline_at = datetime.now(timezone.utc) - timedelta(seconds=1)
    a = audience(room)
    result = send(a, room, msg("response.submit", {"runId": run, "option": 1}))
    assert result.status_code == 409 and result.json()["code"] == "QUESTION_CLOSED"
    with Session() as db:
        assert db.get(QuestionRun, run).status == "open"


def test_history_presentation_metadata_is_pushed_to_connected_room(host, room):
    target = host.post("/api/v1/sessions", json={"title": "empty"}).json()
    with host.websocket_connect(path(target, ticket(host, target))) as ws:
        assert ws.receive_json()["payload"]["manifest"] is None
        result = host.post(
            f"/api/v1/sessions/{target['id']}/history/load",
            json={
                "sourceId": room["id"],
                "sourceVersion": 0,
                "baseVersion": 0,
                "selections": {"presentation": True},
            },
        )
        assert result.status_code == 200
        update = ws.receive_json()
        assert update["type"] == "session.state"
        assert update["payload"]["manifest"]["id"] == "deck"
        assert update["payload"]["state"]["presentation"]["slideId"] == "intro"
