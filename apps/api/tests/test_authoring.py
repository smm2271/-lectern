from app.authoring import empty_document
from fastapi.testclient import TestClient
from app.main import app


def create(host):
    response = host.post("/api/v1/presentations", json={"title": "原生簡報"})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_revisions_optimistic_restore_and_pinned_classroom(host):
    pid = create(host)
    r = host.get("/api/v1/presentations/" + pid).json()
    doc = r["document"]
    sid = host.post(
        "/api/v1/sessions", json={"title": "教學", "presentationId": pid}
    ).json()["id"]
    doc["slides"][0]["html"] = "<h1>修改後</h1>"
    assert (
        host.post(
            f"/api/v1/presentations/{pid}/save",
            json={"baseRevision": 1, "document": doc},
        ).status_code
        == 200
    )
    assert (
        host.post(
            f"/api/v1/presentations/{pid}/save",
            json={"baseRevision": 1, "document": doc},
        ).status_code
        == 409
    )
    frozen = host.get(f"/api/v1/sessions/{sid}/native").json()
    assert frozen["slides"][0]["html"] != doc["slides"][0]["html"]
    restore = host.post(
        f"/api/v1/presentations/{pid}/restore", json={"baseRevision": 2, "number": 1}
    )
    assert restore.status_code == 200 and restore.json()["revision"] == 3
    assert len(host.get(f"/api/v1/presentations/{pid}/revisions").json()) == 3


def test_native_source_not_public_and_asset_token(host):
    pid = create(host)
    with TestClient(app, base_url="https://testserver") as other:
        assert other.get("/api/v1/presentations/" + pid).status_code == 401
    a = host.post(
        "/api/v1/assets",
        json={
            "presentationId": pid,
            "name": "test.txt",
            "mime": "text/plain",
            "base64": "aGVsbG8=",
        },
    )
    assert a.status_code == 201
    with TestClient(app, base_url="https://testserver") as other:
        assert other.get(a.json()["url"]).content == b"hello"
        assert (
            other.get(a.json()["url"].replace("signature=", "signature=x")).status_code
            == 403
        )


def rpc(host, name, args):
    return host.post(
        "/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": name, "arguments": args},
        },
    ).json()


def test_agent_batch_rollback_and_commit(host):
    import json

    pid = create(host)
    draft = json.loads(
        rpc(host, "begin_change", {"presentationId": pid, "baseRevision": 1})["result"][
            "content"
        ][0]["text"]
    )
    args = {"presentationId": pid, "changeId": draft["changeId"]}
    broken = rpc(
        host,
        "apply_change",
        {
            **args,
            "operations": [
                {"type": "create_slide"},
                {"type": "delete_slide", "slideId": "missing"},
            ],
        },
    )
    assert "error" in broken
    assert host.get("/api/v1/presentations/" + pid).json()["revision"] == 1
    rpc(
        host,
        "apply_change",
        {**args, "operations": [{"type": "create_slide", "slide": {"title": "新頁"}}]},
    )
    rpc(host, "commit_change", args)
    read = host.get("/api/v1/presentations/" + pid).json()
    assert read["revision"] == 2 and len(read["document"]["slides"]) == 2
    assert "error" in rpc(host, "commit_change", args)


def test_detach_layout_preserves_binding_and_source(host):
    pid = create(host)
    r = host.get("/api/v1/presentations/" + pid).json()
    doc = r["document"]
    s = doc["slides"][0]
    doc["theme"]["layouts"] = [
        {
            "id": "cover",
            "html": "<h1>{{title}}</h1><div>{{content}}</div>",
            "css": "h1{color:red}",
            "js": "",
        }
    ]
    s.update(layoutId="cover", bindings={"title": "標題"}, html="<p>內容</p>")
    host.post(
        f"/api/v1/presentations/{pid}/save", json={"baseRevision": 1, "document": doc}
    )
    result = host.post(
        f"/api/v1/presentations/{pid}/operations",
        json={
            "baseRevision": 2,
            "operations": [{"type": "detach_layout", "slideId": s["id"]}],
        },
    )
    assert result.status_code == 200, result.text
    s = result.json()["document"]["slides"][0]
    assert (
        s["layoutId"] is None
        and s["html"] == "<h1>標題</h1><div><p>內容</p></div>"
        and "color:red" in s["css"]
    )


def test_portable_package_asset_reference_and_deletion_guard(host):
    pid = create(host)
    asset = host.post(
        "/api/v1/assets",
        json={
            "presentationId": pid,
            "name": "text",
            "mime": "text/plain",
            "base64": "aGVsbG8=",
        },
    ).json()
    doc = host.get("/api/v1/presentations/" + pid).json()["document"]
    doc["slides"][0]["html"] = '<img src="' + asset["reference"] + '">'
    assert (
        host.post(
            f"/api/v1/presentations/{pid}/save",
            json={"baseRevision": 1, "document": doc},
        ).status_code
        == 200
    )
    packed = host.post(f"/api/v1/presentations/{pid}/package", json={}).json()
    imported = host.post("/api/v1/presentations", json=packed)
    assert imported.status_code == 201, imported.text
    read = host.get("/api/v1/presentations/" + imported.json()["id"]).json()
    assert asset["reference"] not in read["document"]["slides"][0]["html"]
    assert (
        host.post(
            "/api/v1/assets/" + asset["id"] + "/manage", json={"delete": True}
        ).status_code
        == 409
    )


def test_bearer_token_revocation_and_staged_assets_atomic_commit(host):
    import json

    pid = create(host)
    token = host.post("/api/v1/author-tokens", json={"name": "agent"}).json()
    with TestClient(app, base_url="https://testserver") as agent:
        agent.headers["authorization"] = "Bearer " + token["token"]
        draft = json.loads(
            rpc(agent, "begin_change", {"presentationId": pid, "baseRevision": 1})[
                "result"
            ]["content"][0]["text"]
        )
        args = {"presentationId": pid, "changeId": draft["changeId"]}
        asset = json.loads(
            rpc(
                agent,
                "upload_asset",
                {**args, "name": "staged", "mime": "text/plain", "base64": "aGVsbG8="},
            )["result"]["content"][0]["text"]
        )
        assert not host.get("/api/v1/assets?presentationId=" + pid).json()
        doc = host.get("/api/v1/presentations/" + pid).json()["document"]
        slide = doc["slides"][0]
        slide["html"] = '<img src="' + asset["reference"] + '">'
        assert (
            host.post(
                f"/api/v1/presentations/{pid}/save",
                json={"baseRevision": 1, "document": doc},
            ).status_code
            == 403
        )
        assert "result" in rpc(
            agent,
            "apply_change",
            {
                **args,
                "operations": [
                    {
                        "type": "write_slide_source",
                        "slideId": slide["id"],
                        "source": {"html": slide["html"]},
                    }
                ],
            },
        )
        assert "result" in rpc(agent, "commit_change", args)
        assert len(host.get("/api/v1/assets?presentationId=" + pid).json()) == 1
        assert (
            host.post("/api/v1/author-tokens/" + token["id"] + "/revoke").status_code
            == 200
        )
        assert "error" in rpc(agent, "read_manifest", {"presentationId": pid})


def test_bound_quiz_definitions_not_leaked_to_playback(host):
    pid = create(host)
    doc = host.get("/api/v1/presentations/" + pid).json()["document"]
    question = {
        "prompt": "Quiz",
        "options": ["A", "B"],
        "correctAnswer": 1,
        "explanation": "private explanation",
        "visibility": "manual",
    }
    doc["slides"][0]["questions"] = [question]
    doc["questionBank"] = [{"id": "q", "definition": question}]
    assert (
        host.post(
            f"/api/v1/presentations/{pid}/save",
            json={"baseRevision": 1, "document": doc},
        ).status_code
        == 200
    )
    room = host.post(
        "/api/v1/sessions", json={"title": "Quiz", "presentationId": pid}
    ).json()
    with TestClient(app, base_url="https://testserver") as audience:
        audience.post("/api/v1/join", json={"code": room["code"]})
        snap = audience.get("/api/v1/sessions/" + room["id"]).json()
        native = audience.get("/api/v1/sessions/" + room["id"] + "/native").json()
        assert "correctAnswer" not in str(snap) and "correctAnswer" not in str(native)
        assert "private explanation" not in str(
            snap
        ) and "private explanation" not in str(native)
