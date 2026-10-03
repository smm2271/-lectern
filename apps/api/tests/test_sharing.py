import base64
from datetime import datetime, timedelta, timezone

import pytest
from app.authoring import empty_document
from app.db import Session
from app.main import app
from app.models import Asset, Classroom, PresentationShare, User
from argon2 import PasswordHasher
from fastapi.testclient import TestClient
from sqlalchemy import select
from test_bundles import fixture_bundle


def create(host, document=None):
    r = host.post(
        "/api/v1/presentations",
        json={"title": "分享測試", "document": document or empty_document()},
    )
    assert r.status_code == 201, r.text
    return r.json()["id"]


def share(host, pid, **options):
    r = host.post(f"/api/v1/presentations/{pid}/shares", json=options)
    assert r.status_code == 201, r.text
    return r.json()


def viewer():
    return TestClient(app, base_url="https://testserver")


def other_teacher():
    with Session.begin() as db:
        db.add(
            User(
                id="other-owner",
                username="other",
                password_hash=PasswordHasher().hash("other-password-long"),
            )
        )
    client = viewer()
    login = client.post(
        "/api/v1/auth/login",
        json={"username": "other", "password": "other-password-long"},
    )
    client.headers["x-csrf-token"] = login.json()["csrf"]
    return client


def test_public_pinned_version_and_no_classroom_or_quiz_secrets(host):
    document = empty_document()
    document["slides"][0]["html"] = "<h1>Original</h1>"
    document["slides"][0]["questions"] = [
        {"prompt": "secret", "options": ["a", "b"], "correctAnswer": 1}
    ]
    pid = create(host, document)
    link = share(host, pid, revision=1)
    document["slides"][0]["html"] = "<h1>Changed</h1>"
    assert (
        host.post(
            f"/api/v1/presentations/{pid}/save",
            json={"baseRevision": 1, "document": document},
        ).status_code
        == 200
    )
    public = viewer()
    response = public.get(f"/api/v1/shared-presentations/{link['id']}")
    assert (
        response.status_code == 200 and response.headers["cache-control"] == "no-store"
    )
    content = response.json()
    assert (
        content["revision"] == 1
        and "Original" in content["document"]["slides"][0]["html"]
    )
    assert "questions" not in content["document"]["slides"][0]
    assert "questionBank" not in content["document"]
    assert public.get(f"/api/v1/presentations/{pid}").status_code == 401
    assert (
        public.post(
            f"/api/v1/shared-presentations/{link['id']}/copy", json={}
        ).status_code
        == 401
    )
    with Session() as db:
        assert not db.scalars(select(Classroom)).all()


def test_teacher_copy_has_independent_assets_and_editing(host):
    pid = create(host)
    aid = host.post(
        "/api/v1/assets",
        json={
            "name": "pic.svg",
            "mime": "image/svg+xml",
            "presentationId": pid,
            "base64": base64.b64encode(
                b'<svg xmlns="http://www.w3.org/2000/svg"/>'
            ).decode(),
        },
    ).json()["id"]
    doc = host.get(f"/api/v1/presentations/{pid}").json()["document"]
    doc["slides"][0]["html"] = f'<img src="asset://{aid}">'
    host.post(
        f"/api/v1/presentations/{pid}/save", json={"baseRevision": 1, "document": doc}
    )
    link = share(host, pid, revision=2)
    other = other_teacher()
    assert other.get(f"/api/v1/presentations/{pid}/shares").status_code == 404
    copied = other.post(f"/api/v1/shared-presentations/{link['id']}/copy", json={})
    assert copied.status_code == 201, copied.text
    new_id = copied.json()["id"]
    result = other.get(f"/api/v1/presentations/{new_id}").json()
    assert new_id != pid and result["revision"] == 1
    with Session() as db:
        asset = db.scalar(select(Asset).where(Asset.presentation_id == new_id))
        assert asset.owner_id == "other-owner" and asset.id != aid
        assert "asset://" + asset.id in result["document"]["slides"][0]["html"]
    result["document"]["slides"][0]["html"] = "<h1>My independent edit</h1>"
    assert (
        other.post(
            f"/api/v1/presentations/{new_id}/save",
            json={"baseRevision": 1, "document": result["document"]},
        ).status_code
        == 200
    )
    assert host.get(f"/api/v1/presentations/{pid}").json()["document"] == doc
    host.post(f"/api/v1/presentations/{pid}/shares/{link['id']}/revoke", json={})
    assert other.get(f"/api/v1/presentations/{new_id}").status_code == 200
    assert host.get(f"/api/v1/presentations/{new_id}").status_code == 404


def test_scoped_asset_access_and_revocation(host):
    pid = create(host)
    assets = [
        host.post(
            "/api/v1/assets",
            json={
                "name": f"{i}.txt",
                "mime": "text/plain",
                "presentationId": pid,
                "base64": base64.b64encode(f"asset-{i}".encode()).decode(),
            },
        ).json()["id"]
        for i in range(2)
    ]
    document = host.get(f"/api/v1/presentations/{pid}").json()["document"]
    document["slides"][0]["html"] = f'<img src="asset://{assets[0]}">'
    host.post(
        f"/api/v1/presentations/{pid}/save",
        json={"baseRevision": 1, "document": document},
    )
    link = share(host, pid)
    prefix = f"/api/v1/shared-presentations/{link['id']}"
    public = viewer()
    assert public.get(prefix + "/assets/" + assets[0]).content == b"asset-0"
    assert public.get(prefix + "/status").json() == {"available": True}
    assert public.get(prefix + "/assets/" + assets[1]).status_code == 404
    assert (
        host.post(
            f"/api/v1/presentations/{pid}/shares/{link['id']}/revoke", json={}
        ).status_code
        == 200
    )
    assert public.get(prefix).status_code == 404
    assert public.get(prefix + "/status").status_code == 404
    assert public.get(prefix + "/assets/" + assets[0]).status_code == 404
    assert host.get(f"/api/v1/presentations/{pid}/shares").json()[0]["revoked"]


def test_bundle_share_resources_and_independent_copy(host):
    pid = host.post(
        "/api/v1/presentation-bundles?title=Bundle", content=fixture_bundle()
    ).json()["id"]
    link = share(host, pid)
    public = viewer()
    prefix = f"/api/v1/shared-presentations/{link['id']}"
    document = public.get(prefix).json()["document"]
    entry = document["runtime"]["url"]
    assert "asset" not in document["runtime"]
    response = public.get(entry)
    assert (
        response.status_code == 200
        and "sandbox allow-scripts" in response.headers["content-security-policy"]
    )
    assert prefix.encode() in response.content
    assert public.get(entry.replace("index.html", "assets/main.js")).status_code == 200
    other = other_teacher()
    new_id = other.post(prefix + "/copy", json={}).json()["id"]
    copied = other.get(f"/api/v1/presentations/{new_id}").json()["document"]
    original = host.get(f"/api/v1/presentations/{pid}").json()["document"]
    assert copied["runtime"]["asset"] != original["runtime"]["asset"]
    host.post(f"/api/v1/presentations/{pid}/shares/{link['id']}/revoke", json={})
    assert public.get(entry).status_code == 404
    assert (
        other.post(f"/api/v1/presentations/{new_id}/preview", json={}).status_code
        == 200
    )


def test_share_permissions_csrf_expiration_and_archive(host):
    pid = create(host)
    other = other_teacher()
    assert other.post(f"/api/v1/presentations/{pid}/shares", json={}).status_code == 404
    assert (
        host.post(
            f"/api/v1/presentations/{pid}/shares", json={}, headers={"x-csrf-token": ""}
        ).status_code
        == 403
    )
    readonly = share(host, pid, allowCopy=False)
    prefix = f"/api/v1/shared-presentations/{readonly['id']}"
    assert other.post(prefix + "/copy", json={}).status_code == 403
    assert (
        other.post(
            f"/api/v1/presentations/{pid}/shares/{readonly['id']}/revoke", json={}
        ).status_code
        == 404
    )
    with Session.begin() as db:
        db.get(PresentationShare, readonly["id"]).expires_at = datetime.now(
            timezone.utc
        ) - timedelta(seconds=1)
    assert viewer().get(prefix).status_code == 404
    link = share(host, pid, expiresDays=7)
    assert link["expiresAt"]
    assert (
        host.post(
            f"/api/v1/presentations/{pid}/manage",
            json={"baseRevision": 1, "archived": True},
        ).status_code
        == 200
    )
    assert viewer().get(f"/api/v1/shared-presentations/{link['id']}").status_code == 404
    assert host.post(f"/api/v1/presentations/{pid}/shares", json={}).status_code == 409
    host.post(
        f"/api/v1/presentations/{pid}/manage",
        json={"baseRevision": 2, "archived": False},
    )
    assert viewer().get(f"/api/v1/shared-presentations/{link['id']}").status_code == 404


@pytest.mark.parametrize(
    "options",
    [
        {"allowCopy": "false"},
        {"revision": True},
        {"expiresDays": -1},
        {"expiresDays": 1.5},
    ],
)
def test_strict_share_options(host, options):
    pid = create(host)
    assert (
        host.post(f"/api/v1/presentations/{pid}/shares", json=options).status_code
        == 400
    )
