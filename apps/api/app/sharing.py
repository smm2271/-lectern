"""Revocable revision links and independent copies, including scoped assets."""

import copy
import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from urllib.parse import quote

from fastapi import Request
from fastapi.responses import JSONResponse, Response
from sqlalchemy import select

from .authoring import owned_presentation, playback_document, revision, validate_assets
from .bundles import inspect_bundle, serve_file
from .db import Session
from .domain import DomainError
from .models import Asset, Presentation, PresentationShare, Revision, uid

HEADERS = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
}
BUNDLE_CSP = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' http: https: blob:; style-src 'unsafe-inline' http: https:; img-src http: https: data: blob:; font-src http: https: data:; media-src http: https: blob:; connect-src http: https:; worker-src 'none'; frame-src 'none'; base-uri http: https:; form-action 'none'"


def references(document):
    return set(re.findall(r"asset://([\w-]+)", json.dumps(document)))


def shared(db, token, lock=False):
    query = select(PresentationShare).where(PresentationShare.id == token)
    share = db.scalar(query.with_for_update() if lock else query)
    now = datetime.now(timezone.utc)
    if not share or share.revoked_at or (share.expires_at and share.expires_at <= now):
        raise DomainError("SHARE_UNAVAILABLE", 404)
    rev = db.get(Revision, share.revision_id)
    if not rev:
        raise DomainError("SHARE_UNAVAILABLE", 404)
    presentation = db.get(Presentation, rev.presentation_id)
    if not presentation or presentation.archived:
        raise DomainError("SHARE_UNAVAILABLE", 404)
    return share, rev, presentation


def share_info(share, rev):
    return {
        "id": share.id,
        "path": f"/share/{share.id}",
        "title": share.title,
        "revision": rev.number,
        "allowCopy": share.allow_copy,
        "createdAt": share.created_at.isoformat(),
        "expiresAt": share.expires_at.isoformat() if share.expires_at else None,
        "revoked": share.revoked_at is not None,
    }


def accessible_asset(db, rev, presentation, aid):
    if aid not in references(playback_document(rev.document)):
        raise DomainError("NOT_FOUND", 404)
    asset = db.get(Asset, aid)
    if (
        not asset
        or asset.owner_id != presentation.owner_id
        or asset.presentation_id not in (None, presentation.id)
        or asset.staged_change_id
    ):
        raise DomainError("NOT_FOUND", 404)
    return asset


def install(app, author):
    @app.get("/api/v1/presentations/{pid}/shares")
    def list_shares(pid: str, request: Request):
        with Session() as db:
            p = owned_presentation(db, pid, author(request, db))
            rows = db.execute(
                select(PresentationShare, Revision)
                .join(Revision, Revision.id == PresentationShare.revision_id)
                .where(Revision.presentation_id == p.id)
                .order_by(PresentationShare.created_at.desc())
            ).all()
            return JSONResponse([share_info(s, r) for s, r in rows], headers=HEADERS)

    @app.post("/api/v1/presentations/{pid}/shares", status_code=201)
    def create_share(pid: str, request: Request, data: dict):
        number, days, allow_copy = (
            data.get("revision"),
            data.get("expiresDays", 0),
            data.get("allowCopy", True),
        )
        if (
            (number is not None and (type(number) is not int or number < 1))
            or type(days) is not int
            or days not in (0, 7, 30, 90)
            or type(allow_copy) is not bool
        ):
            raise DomainError("INVALID_SHARE_OPTIONS")
        with Session.begin() as db:
            p = owned_presentation(db, pid, author(request, db, True), True)
            if p.archived:
                raise DomainError("PRESENTATION_ARCHIVED", 409)
            rev = revision(db, p, number)
            share = PresentationShare(
                revision_id=rev.id,
                title=p.title,
                allow_copy=allow_copy,
                expires_at=datetime.now(timezone.utc) + timedelta(days=days)
                if days
                else None,
            )
            db.add(share)
            db.flush()
            return JSONResponse(
                share_info(share, rev), status_code=201, headers=HEADERS
            )

    @app.post("/api/v1/presentations/{pid}/shares/{token}/revoke")
    def revoke_share(pid: str, token: str, request: Request):
        with Session.begin() as db:
            p = owned_presentation(db, pid, author(request, db, True), True)
            share = db.get(PresentationShare, token)
            rev = db.get(Revision, share.revision_id) if share else None
            if not rev or rev.presentation_id != p.id:
                raise DomainError("NOT_FOUND", 404)
            share.revoked_at = share.revoked_at or datetime.now(timezone.utc)
        return {"revoked": True}

    @app.get("/api/v1/shared-presentations/{token}")
    def read_share(token: str):
        with Session() as db:
            share, rev, _ = shared(db, token)
            document = playback_document(rev.document)
            prefix = f"/api/v1/shared-presentations/{token}"
            runtime = document.get("runtime", {})
            if runtime.get("type") == "bundle":
                aid = runtime.pop("asset").removeprefix("asset://")
                runtime["url"] = f"{prefix}/bundle/{aid}/" + quote(runtime["entry"])
            document = json.loads(
                re.sub(
                    r"asset://([\w-]+)",
                    lambda m: f"{prefix}/assets/{m[1]}",
                    json.dumps(document),
                )
            )
            return JSONResponse(
                {
                    "title": share.title,
                    "revision": rev.number,
                    "allowCopy": share.allow_copy,
                    "expiresAt": share.expires_at.isoformat()
                    if share.expires_at
                    else None,
                    "document": document,
                },
                headers=HEADERS,
            )

    @app.get("/api/v1/shared-presentations/{token}/status")
    def share_status(token: str):
        with Session() as db:
            row = db.execute(
                select(PresentationShare, Presentation.archived)
                .join(Revision, Revision.id == PresentationShare.revision_id)
                .join(Presentation, Presentation.id == Revision.presentation_id)
                .where(PresentationShare.id == token)
            ).first()
            now = datetime.now(timezone.utc)
            if (
                not row
                or row[1]
                or row[0].revoked_at
                or (row[0].expires_at and row[0].expires_at <= now)
            ):
                raise DomainError("SHARE_UNAVAILABLE", 404)
        return JSONResponse({"available": True}, headers=HEADERS)

    @app.get("/api/v1/shared-presentations/{token}/assets/{aid}")
    def share_asset(token: str, aid: str):
        with Session() as db:
            _, rev, p = shared(db, token)
            asset = accessible_asset(db, rev, p, aid)
            if asset.mime == "application/zip":
                raise DomainError("NOT_FOUND", 404)
            return Response(
                asset.data,
                media_type=asset.mime,
                headers={
                    **HEADERS,
                    "Access-Control-Allow-Origin": "*",
                    "X-Content-Type-Options": "nosniff",
                    "Content-Security-Policy": "sandbox",
                },
            )

    @app.get("/api/v1/shared-presentations/{token}/bundle/{aid}/{path:path}")
    def share_bundle(token: str, aid: str, path: str):
        with Session() as db:
            _, rev, p = shared(db, token)
            runtime = rev.document.get("runtime", {})
            if (
                runtime.get("type") != "bundle"
                or runtime.get("asset") != "asset://" + aid
            ):
                raise DomainError("NOT_FOUND", 404)
            asset = accessible_asset(db, rev, p, aid)
            metadata = inspect_bundle(asset.data, verify_contents=False)
            prefix = f"/api/v1/shared-presentations/{token}/bundle/{aid}/"
            content, mime = serve_file(asset.data, path, prefix, metadata["root"])
            return Response(
                content,
                media_type=mime,
                headers={
                    **HEADERS,
                    "Access-Control-Allow-Origin": "*",
                    "X-Content-Type-Options": "nosniff",
                    "Content-Security-Policy": BUNDLE_CSP,
                },
            )

    @app.post("/api/v1/shared-presentations/{token}/copy", status_code=201)
    def copy_share(token: str, request: Request):
        with Session.begin() as db:
            owner = author(request, db, True)
            share, rev, source = shared(db, token, True)
            if not share.allow_copy:
                raise DomainError("SHARE_COPY_DISABLED", 403)
            validate_assets(db, source.owner_id, source.id, rev.document)
            p = Presentation(
                id=uid(), owner_id=owner, title=(share.title + "（副本）")[:200], head=1
            )
            db.add(p)
            db.flush()
            mapping, total = {}, 0
            for aid in references(rev.document):
                old = db.get(Asset, aid)
                total += len(old.data)
                if total > 50 * 1024 * 1024:
                    raise DomainError("ASSET_PACKAGE_TOO_LARGE", 413)
                asset = Asset(
                    id=uid(),
                    owner_id=owner,
                    presentation_id=p.id,
                    name=old.name,
                    mime=old.mime,
                    hash=hashlib.sha256(old.data).hexdigest(),
                    data=old.data,
                )
                db.add(asset)
                mapping[aid] = asset.id
            document = json.loads(
                re.sub(
                    r"asset://([\w-]+)",
                    lambda m: "asset://" + mapping[m[1]],
                    json.dumps(copy.deepcopy(rev.document)),
                )
            )
            db.flush()
            validate_assets(db, owner, p.id, document)
            db.add(
                Revision(
                    presentation_id=p.id,
                    number=1,
                    document=document,
                    message=f"複製分享簡報（來源修訂 {rev.number}）",
                )
            )
            return {"id": p.id, "revision": 1}
