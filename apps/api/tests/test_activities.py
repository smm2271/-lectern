import io, os, uuid
import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader
from app.main import app
from app.authoring import empty_document
from app.pdf_worker import render_pdf


def cmd(client, sid, typ, payload=None):
    version = client.get(f"/api/v1/sessions/{sid}").json()["state"]["version"]
    return client.post(
        f"/api/v1/sessions/{sid}/commands",
        json={
            "protocol": 1,
            "commandId": str(uuid.uuid4()),
            "baseVersion": version,
            "type": typ,
            "payload": payload or {},
        },
    )


@pytest.mark.parametrize(
    "definition,answer,bad,key",
    [
        (
            {"type": "choice", "multiple": True, "options": ["A", "B"]},
            {"options": [0, 1]},
            {"options": [0, 0]},
            "counts",
        ),
        ({"type": "word_cloud"}, {"text": "Lectern"}, {"text": ""}, "words"),
        ({"type": "open_text"}, {"text": "我的回答"}, {"text": 123}, "texts"),
        (
            {"type": "rating", "minimum": 1, "maximum": 5},
            {"value": 4},
            {"value": True},
            "average",
        ),
        (
            {"type": "ranking", "options": ["A", "B", "C"]},
            {"ranking": [2, 0, 1]},
            {"ranking": [0, 1]},
            "scores",
        ),
    ],
)
def test_question_types_and_private_results(host, room, definition, answer, bad, key):
    sid = room["id"]
    run = host.post(
        f"/api/v1/sessions/{sid}/questions",
        json={"prompt": "問題", "visibility": "manual", **definition},
    )
    assert run.status_code == 201, run.text
    rid = run.json()["id"]
    assert cmd(host, sid, "question.open", {"runId": rid}).status_code == 200
    with TestClient(app, base_url="https://testserver") as audience:
        audience.post("/api/v1/join", json={"code": room["code"]})
        assert (
            cmd(
                audience, sid, "response.submit", {"runId": rid, "answer": bad}
            ).status_code
            == 400
        )
        assert (
            cmd(
                audience, sid, "response.submit", {"runId": rid, "answer": answer}
            ).status_code
            == 200
        )
        private = audience.get(f"/api/v1/sessions/{sid}").json()["runs"][0]
        assert private["myAnswer"] == answer and "results" not in private
        cmd(host, sid, "question.close", {"runId": rid})
        assert (
            "results" not in audience.get(f"/api/v1/sessions/{sid}").json()["runs"][0]
        )
        cmd(host, sid, "question.reveal", {"runId": rid})
        result = audience.get(f"/api/v1/sessions/{sid}").json()["runs"][0]["results"]
        assert (
            key in result
            and result["total"] == 1
            and "participantId" not in str(result)
        )


def test_drawing_undo_redo_clear_and_chat_readonly(host, room):
    sid = room["id"]
    board = "board-one"
    assert cmd(host, sid, "drawing.create", {"boardId": board}).status_code == 200
    assert (
        cmd(
            host, sid, "drawing.commit", {"boardId": board, "points": [[0, 0], [1, 1]]}
        ).status_code
        == 200
    )
    assert (
        cmd(
            host, sid, "drawing.commit", {"boardId": board, "points": [[0, 0], [2, 1]]}
        ).status_code
        == 400
    )
    cmd(host, sid, "drawing.clear", {"boardId": board})
    cmd(host, sid, "drawing.undo", {"boardId": board})
    snapshot = host.get(f"/api/v1/sessions/{sid}").json()
    assert len(snapshot["state"]["drawings"][board]["strokes"]) == 1
    assert "history" not in snapshot["state"]["drawings"][board]
    assert cmd(host, sid, "drawing.redo", {"boardId": board}).status_code == 200
    cmd(host, sid, "chat.configure", {"enabled": True})
    with TestClient(app, base_url="https://testserver") as audience:
        audience.post("/api/v1/join", json={"code": room["code"]})
        assert (
            cmd(audience, sid, "drawing.clear", {"boardId": board}).status_code == 403
        )
        assert (
            cmd(
                audience, sid, "chat.send", {"text": "<script>alert(1)</script>"}
            ).status_code
            == 200
        )
        message = audience.get(f"/api/v1/sessions/{sid}").json()["state"]["chat"][
            "messages"
        ][0]
        assert message["name"] == "匿名" and "participantId" not in message
        cmd(host, sid, "session.end")
        assert cmd(audience, sid, "chat.send", {"text": "closed"}).status_code == 409


def test_history_new_instances_and_source_conflict(host, room):
    sid = room["id"]
    rid = host.post(
        f"/api/v1/sessions/{sid}/questions",
        json={"prompt": "歷史", "options": ["A", "B"]},
    ).json()["id"]
    cmd(host, sid, "question.open", {"runId": rid})
    cmd(host, sid, "drawing.create", {"boardId": "history-board"})
    target = host.post("/api/v1/sessions", json={"title": "新課堂"}).json()["id"]
    preview = host.post(
        f"/api/v1/sessions/{target}/history/preview", json={"sourceId": sid}
    ).json()
    args = {
        "sourceId": sid,
        "sourceVersion": preview["sourceVersion"],
        "baseVersion": preview["targetVersion"],
        "selections": {"questions": True, "drawings": True, "presentation": True},
    }
    cmd(host, sid, "timer.start", {"durationMs": 1000})
    assert (
        host.post(f"/api/v1/sessions/{target}/history/load", json=args).status_code
        == 409
    )
    args["sourceVersion"] += 1
    result = host.post(f"/api/v1/sessions/{target}/history/load", json=args)
    assert result.status_code == 200, result.text
    snap = host.get(f"/api/v1/sessions/{target}").json()
    assert (
        snap["runs"][0]["id"] != rid
        and snap["runs"][0]["status"] == "draft"
        and snap["runs"][0]["results"]["total"] == 0
    )
    assert (
        snap["state"]["imports"][0]["sourceId"] == sid
        and len(snap["state"]["drawings"]) == 1
    )


def test_pdf_export_pinned_and_authorized(host):
    pid = host.post("/api/v1/presentations", json={"title": "PDF"}).json()["id"]
    job = host.post(f"/api/v1/presentations/{pid}/exports", json={"number": 1})
    assert job.status_code == 202
    jid = job.json()["id"]
    assert host.get(f"/api/v1/exports/{jid}/download").status_code == 409
    with TestClient(app, base_url="https://testserver") as other:
        assert other.get(f"/api/v1/exports/{jid}").status_code == 401


@pytest.mark.skipif(
    not os.environ.get("CHROMIUM_PATH") and not os.environ.get("RUN_PDF_TEST"),
    reason="Chromium required",
)
def test_real_pdf_shared_runtime_layout_reveal_and_js():
    document = empty_document()
    slide = document["slides"][0]
    document.update(
        pdfPolicy="every_step", globalJs="window.boots=(window.boots||0)+1;"
    )
    document["theme"]["layouts"] = [
        {
            "id": "cover",
            "html": "<h1>{{title}}</h1>{{content}}",
            "css": "h1{font-size:70px}",
            "js": "",
        }
    ]
    slide.update(
        layoutId="cover",
        bindings={"title": "Pinned slide"},
        html='<p class="answer">Reveal</p><p id="boot"></p>',
        js='document.querySelector("#boot").textContent="boot "+window.boots',
        revealSteps=2,
        reveal=[{"selector": ".answer", "enter": 2}],
    )
    pdf = PdfReader(io.BytesIO(render_pdf(document, {})))
    assert len(pdf.pages) == 3
    assert (
        "Reveal" not in pdf.pages[0].extract_text()
        and "Reveal" in pdf.pages[2].extract_text()
    )
    assert all(
        "boot 1" in page.extract_text() and "Pinned slide" in page.extract_text()
        for page in pdf.pages
    )


def test_history_questions_are_anonymous_with_new_vote_counts(host, room):
    sid = room["id"]
    board = host.get(f"/api/v1/sessions/{sid}/qa").json()[0]["id"]
    with TestClient(app, base_url="https://testserver") as audience:
        audience.post("/api/v1/join", json={"code": room["code"]})
        assert (
            cmd(
                audience,
                sid,
                "qa.submit",
                {"boardId": board, "text": "歷史 FAQ", "anonymous": False},
            ).status_code
            == 200
        )
    target = host.post("/api/v1/sessions", json={"title": "FAQ 載入"}).json()["id"]
    version = host.get(f"/api/v1/sessions/{sid}").json()["state"]["version"]
    result = host.post(
        f"/api/v1/sessions/{target}/history/load",
        json={
            "sourceId": sid,
            "sourceVersion": version,
            "baseVersion": 0,
            "selections": {"qaBoards": True, "qaQuestions": True},
        },
    )
    assert result.status_code == 200, result.text
    copied = host.get(f"/api/v1/sessions/{target}/qa").json()[1]["questions"][0]
    assert (
        copied["text"] == "歷史 FAQ"
        and copied["name"] is None
        and copied["votes"] == 0
        and copied["fromHistory"]
    )


@pytest.mark.skipif(
    not os.environ.get("CHROMIUM_PATH") and not os.environ.get("RUN_PDF_TEST"),
    reason="Chromium required",
)
def test_detached_layout_runs_both_sources_with_separate_scopes():
    from app.authoring import materialize

    document = empty_document()
    slide = document["slides"][0]
    document["theme"]["layouts"] = [
        {
            "id": "cover",
            "html": "{{content}}",
            "css": "",
            "js": "const value='layout';document.querySelector('#layout').textContent=value;return ()=>{}",
        }
    ]
    slide.update(
        layoutId="cover",
        html='<p id="layout"></p><p id="source"></p>',
        js="const value='slide';document.querySelector('#source').textContent=value;return ()=>{}",
    )
    detached = materialize(slide, document["theme"])
    detached["layoutId"] = None
    document["slides"] = [detached]
    content = PdfReader(io.BytesIO(render_pdf(document, {}))).pages[0].extract_text()
    assert "layout" in content and "slide" in content
