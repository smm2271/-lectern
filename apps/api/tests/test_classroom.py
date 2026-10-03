import json, uuid, os
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from fastapi.testclient import TestClient
from app.main import app
from app.services import command
from app.domain import navigation
from app.db import Session, engine
from app.models import Classroom, Response, QuestionRun


def msg(type, payload=None, version=None, id=None):
    return {
        "protocol": 1,
        "commandId": id or str(uuid.uuid4()),
        "type": type,
        "payload": payload or {},
        **({"baseVersion": version} if version is not None else {}),
    }


def send(host, room, m):
    return host.post(f"/api/v1/sessions/{room['id']}/commands", json=m)


def audience(room):
    c = TestClient(app, base_url="https://testserver")
    r = c.post("/api/v1/join", json={"code": room["code"]})
    assert r.status_code == 200
    return c


def test_navigation_matches_shared_fixtures():
    data = json.loads(
        (
            Path(__file__).parents[3] / "packages/contracts/fixtures/navigation.json"
        ).read_text()
    )
    for c in data["cases"]:
        assert navigation(data["manifest"], c["state"], c["intent"]) == c["expected"]


def test_csrf_and_origin(host):
    assert (
        host.post(
            "/api/v1/sessions", json={"title": "x"}, headers={"x-csrf-token": ""}
        ).status_code
        == 403
    )
    assert (
        host.post(
            "/api/v1/sessions",
            json={"title": "x"},
            headers={"origin": "https://evil.invalid"},
        ).status_code
        == 403
    )


def test_deduplication_and_conflict(host, room):
    m = msg("presentation.next")
    a = send(host, room, m)
    b = send(host, room, m)
    assert a.json() == b.json()
    assert a.json()["state"]["presentation"]["revealStep"] == 1
    assert send(host, room, {**m, "payload": {"bad": True}}).status_code == 409
    stale = send(host, room, msg("presentation.goto", {"slideId": "demo"}, 0))
    assert stale.status_code == 409
    assert (
        send(host, room, msg("presentation.next")).json()["state"]["presentation"][
            "revealStep"
        ]
        == 2
    )


def test_audience_isolation(host, room):
    c = audience(room)
    assert c.get(f"/api/v1/sessions/{room['id']}").json()["role"] == "audience"
    assert send(c, room, msg("presentation.next")).status_code == 403
    other = host.post("/api/v1/sessions", json={"title": "other"}).json()
    assert c.get(f"/api/v1/sessions/{other['id']}").status_code == 403
    assert c.get("/api/v1/sessions").status_code == 401


def test_nickname_and_rejoin(host):
    r = host.post(
        "/api/v1/sessions", json={"title": "names", "identityMode": "nickname"}
    ).json()
    c = TestClient(app, base_url="https://testserver")
    assert c.post("/api/v1/join", json={"code": r["code"]}).status_code == 400
    first = c.post("/api/v1/join", json={"code": r["code"], "nickname": "學生"}).json()
    second = c.post("/api/v1/join", json={"code": r["code"], "nickname": "學生"}).json()
    assert first == second


def test_timer_pause_resume(host, room):
    r = send(host, room, msg("timer.start", {"durationMs": 60000}, 0)).json()
    v = r["version"]
    assert r["state"]["timer"]["status"] == "running"
    r = send(host, room, msg("timer.pause", version=v)).json()
    assert r["state"]["timer"]["remainingMs"] > 59000
    r = send(host, room, msg("timer.resume", version=r["version"])).json()
    assert r["state"]["timer"]["deadlineAt"]


def test_poll_answer_visibility(host, room):
    c = audience(room)
    run = host.post(
        f"/api/v1/sessions/{room['id']}/questions",
        json={
            "prompt": "2+2",
            "options": ["3", "4"],
            "correctAnswer": 1,
            "explanation": "加法",
            "visibility": "manual",
        },
    ).json()["id"]

    def state(client):
        return client.get(f"/api/v1/sessions/{room['id']}").json()

    v = state(host)["state"]["version"]
    assert send(host, room, msg("question.open", {"runId": run}, v)).status_code == 200
    p = state(c)["runs"][0]
    assert "correctAnswer" not in p["definition"]
    assert "results" not in p
    assert (
        send(c, room, msg("response.submit", {"runId": run, "option": 1})).status_code
        == 200
    )
    assert (
        send(c, room, msg("response.submit", {"runId": run, "option": 0})).status_code
        == 200
    )
    with Session() as db:
        assert len(db.query(Response).all()) == 1
    assert (
        send(
            host,
            room,
            msg("question.close", {"runId": run}, state(host)["state"]["version"]),
        ).status_code
        == 200
    )
    assert "results" not in state(c)["runs"][0]
    assert (
        send(
            host,
            room,
            msg("question.reveal", {"runId": run}, state(host)["state"]["version"]),
        ).status_code
        == 200
    )
    p = state(c)["runs"][0]
    assert p["results"]["counts"] == [1, 0]
    assert p["definition"]["correctAnswer"] == 1
    assert (
        send(c, room, msg("response.submit", {"runId": run, "option": 1})).status_code
        == 409
    )


def test_never_results_stay_private(host, room):
    c = audience(room)
    run = host.post(
        f"/api/v1/sessions/{room['id']}/questions",
        json={
            "prompt": "secret",
            "options": ["a", "b"],
            "correctAnswer": 0,
            "visibility": "never",
        },
    ).json()["id"]
    assert "results" not in c.get(f"/api/v1/sessions/{room['id']}").json()["runs"][0]
    assert "results" in host.get(f"/api/v1/sessions/{room['id']}").json()["runs"][0]


def test_tool_force_replace_and_close(host, room):
    r = send(
        host, room, msg("tool.force", {"type": "timer", "instanceId": "timer"}, 0)
    ).json()
    r = send(
        host, room, msg("tool.close", {"instanceId": "timer"}, r["version"])
    ).json()
    assert r["state"]["tools"]["forced"] is None


def test_qa_vote_and_moderation(host, room):
    a = audience(room)
    b = audience(room)
    board = host.post(
        f"/api/v1/sessions/{room['id']}/qa-boards",
        json={"title": "review", "moderation": True},
    ).json()["id"]
    send(
        a, room, msg("qa.submit", {"boardId": board, "text": "問題", "anonymous": True})
    )
    assert not a.get(f"/api/v1/sessions/{room['id']}/qa").json()[1]["questions"]
    q = host.get(f"/api/v1/sessions/{room['id']}/qa").json()[1]["questions"][0]["id"]
    v = host.get(f"/api/v1/sessions/{room['id']}").json()["state"]["version"]
    assert (
        send(
            host, room, msg("qa.moderate", {"questionId": q, "status": "visible"}, v)
        ).status_code
        == 200
    )
    assert send(a, room, msg("qa.vote", {"questionId": q})).status_code == 400
    assert send(b, room, msg("qa.vote", {"questionId": q})).status_code == 200
    assert (
        b.get(f"/api/v1/sessions/{room['id']}/qa").json()[1]["questions"][0]["votes"]
        == 1
    )


def test_ws_ticket_single_use_and_state_restore(host, room):
    t = host.post(f"/api/v1/sessions/{room['id']}/ws-tickets").json()["ticket"]
    with host.websocket_connect(f"/ws/v1/sessions/{room['id']}?ticket={t}") as ws:
        snapshot = ws.receive_json()
        assert snapshot["type"] == "session.snapshot"
        ws.send_json(msg("presentation.next"))
        e = ws.receive_json()
        assert e["type"] == "command.ack"
    t = host.post(f"/api/v1/sessions/{room['id']}/ws-tickets").json()["ticket"]
    with host.websocket_connect(f"/ws/v1/sessions/{room['id']}?ticket={t}") as ws:
        assert ws.receive_json()["payload"]["state"]["presentation"]["revealStep"] == 1
    from starlette.websockets import WebSocketDisconnect
    import pytest

    with pytest.raises(WebSocketDisconnect):
        with host.websocket_connect(f"/ws/v1/sessions/{room['id']}?ticket={t}"):
            pass


def test_ended_room_rejects_new_join_and_commands(host, room):
    assert send(host, room, msg("session.end", version=0)).status_code == 200
    assert send(host, room, msg("presentation.next")).status_code == 409
    c = TestClient(app, base_url="https://testserver")
    assert c.post("/api/v1/join", json={"code": room["code"]}).status_code == 404


def test_postgres_two_hosts_serialize(room):
    import pytest

    if engine.dialect.name != "postgresql":
        pytest.skip("需要真正 PostgreSQL 驗證資料列鎖與併發")
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(
            pool.map(
                lambda _: command(
                    room["id"], "host", "teacher-id", msg("presentation.next")
                ),
                range(2),
            )
        )
    assert sorted(r["version"] for r in results) == [1, 2]
    with Session() as db:
        assert db.get(Classroom, room["id"]).state["presentation"]["revealStep"] == 2


def test_snapshot_is_read_only_and_expiration_is_explicit(host, room):
    from datetime import datetime, timezone, timedelta
    from app.models import QuestionRun

    run = host.post(
        f"/api/v1/sessions/{room['id']}/questions",
        json={"prompt": "期限", "options": ["a", "b"], "visibility": "after_close"},
    ).json()["id"]
    with Session.begin() as db:
        r = db.get(Classroom, room["id"])
        state = dict(r.state)
        state["timer"] = {
            "status": "running",
            "deadlineAt": (
                datetime.now(timezone.utc) - timedelta(seconds=1)
            ).isoformat(),
            "remainingMs": 1000,
        }
        r.state = state
        q = db.get(QuestionRun, run)
        q.status = "open"
        q.deadline_at = datetime.now(timezone.utc) - timedelta(seconds=1)
    snap = host.get(f"/api/v1/sessions/{room['id']}").json()
    assert snap["state"]["timer"]["status"] == "finished"
    assert snap["runs"][0]["status"] == "open"
    with Session() as db:
        assert db.get(Classroom, room["id"]).state["timer"]["status"] == "running"
        assert db.get(QuestionRun, run).status == "open"
    from app.expiration import expire_due

    expire_due()
    assert (
        host.get(f"/api/v1/sessions/{room['id']}").json()["runs"][0]["status"]
        == "closed"
    )
    with Session() as db:
        assert db.get(Classroom, room["id"]).state["timer"]["status"] == "finished"
        assert db.get(QuestionRun, run).status == "closed"


def test_envelope_is_strict_and_payload_cannot_override_intent(host, room):
    assert (
        send(host, room, {**msg("presentation.next"), "protocol": True}).status_code
        == 400
    )
    assert (
        send(
            host, room, {**msg("presentation.next"), "sessionId": "another-room"}
        ).status_code
        == 400
    )
    result = send(
        host, room, msg("presentation.next", {"type": "goto", "slideId": "end"})
    )
    assert result.json()["state"]["presentation"] == {
        "slideId": "intro",
        "revealStep": 1,
    }


def test_participant_identity_survives_joining_another_session(host, room):
    c = audience(room)
    other = host.post("/api/v1/sessions", json={"title": "another"}).json()
    assert c.post("/api/v1/join", json={"code": other["code"]}).status_code == 200
    assert c.get(f"/api/v1/sessions/{room['id']}").status_code == 200
    assert c.get(f"/api/v1/sessions/{other['id']}").status_code == 200
