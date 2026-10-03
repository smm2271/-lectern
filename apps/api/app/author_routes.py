import base64, binascii, copy, hashlib, hmac, json, secrets, time
from datetime import datetime, timezone, timedelta
from fastapi import Request
from fastapi.responses import Response
from sqlalchemy import select
from .db import Session
from .domain import DomainError
from .models import (
    Presentation,
    Revision,
    NamedSnapshot,
    ChangeSet,
    Asset,
    ApiToken,
    uid,
)
from .authoring import (
    empty_document,
    checked,
    owned_presentation,
    revision,
    save,
    apply_operations,
    render_document,
    asset_url,
    SIGNING_KEY,
    validate_assets,
    import_assets,
    playback_document,
)


def install(app, host):
    def author(request, db, mutation=False):
        bearer = request.headers.get("authorization", "")
        if bearer.startswith("Bearer "):
            token = db.get(ApiToken, hashlib.sha256(bearer[7:].encode()).hexdigest())
            if not token or token.expires_at <= datetime.now(timezone.utc):
                raise DomainError("UNAUTHORIZED", 401)
            return token.owner_id
        return host(request, db, mutation)

    from .sharing import install as install_sharing

    install_sharing(app, author)

    @app.get("/api/v1/presentations")
    def listing(request: Request):
        with Session() as db:
            owner = author(request, db)
            return [
                {
                    "id": p.id,
                    "title": p.title,
                    "revision": p.head,
                    "archived": p.archived,
                }
                for p in db.scalars(
                    select(Presentation)
                    .where(Presentation.owner_id == owner)
                    .order_by(Presentation.title)
                )
            ]

    @app.post("/api/v1/presentations", status_code=201)
    def create(data: dict, request: Request):
        with Session.begin() as db:
            owner = author(request, db, True)
            title = data.get("title", "未命名簡報")
            if not isinstance(title, str) or not 1 <= len(title) <= 200:
                raise DomainError("INVALID_TITLE")
            d = checked(data.get("document") or empty_document())
            p = Presentation(id=uid(), owner_id=owner, title=title, head=1)
            db.add(p)
            db.flush()
            d = import_assets(db, owner, p.id, d, data.get("assets", {}))
            validate_assets(db, owner, p.id, d)
            db.add(
                Revision(presentation_id=p.id, number=1, document=d, message="建立簡報")
            )
            return {"id": p.id, "revision": 1}

    @app.post("/api/v1/presentation-bundles", status_code=201)
    async def import_bundle(request: Request):
        from .bundles import MAX_ZIP, inspect_bundle, bundle_document

        with Session() as db:
            owner = author(request, db, True)
        payload = bytearray()
        async for chunk in request.stream():
            payload.extend(chunk)
            if len(payload) > MAX_ZIP:
                raise DomainError("BUNDLE_SIZE", 413)
        metadata = inspect_bundle(bytes(payload))
        title = request.query_params.get("title", "Web Presentation")
        if not 1 <= len(title) <= 200:
            raise DomainError("INVALID_TITLE")
        with Session.begin() as db:
            p = Presentation(id=uid(), owner_id=owner, title=title, head=1)
            db.add(p)
            db.flush()
            asset = Asset(
                id=uid(),
                owner_id=owner,
                presentation_id=p.id,
                name=title + ".zip",
                mime="application/zip",
                hash=hashlib.sha256(payload).hexdigest(),
                data=bytes(payload),
            )
            db.add(asset)
            document = checked(bundle_document(asset.id, metadata))
            db.add(
                Revision(
                    presentation_id=p.id,
                    number=1,
                    document=document,
                    message="匯入 Web Bundle",
                )
            )
            return {"id": p.id, "revision": 1}

    @app.get("/api/v1/bundle-runtime/{aid}/{expires}/{signature}/{path:path}")
    def bundle_content(aid: str, expires: int, signature: str, path: str):
        from .bundles import verify_url, inspect_bundle, serve_file

        verify_url(aid, expires, signature)
        with Session() as db:
            asset = db.get(Asset, aid)
            if not asset or asset.mime != "application/zip" or asset.staged_change_id:
                raise DomainError("NOT_FOUND", 404)
            metadata = inspect_bundle(asset.data, verify_contents=False)
            prefix = f"/api/v1/bundle-runtime/{aid}/{expires}/{signature}/"
            content, mime = serve_file(asset.data, path, prefix, metadata["root"])
            return Response(
                content,
                media_type=mime,
                headers={
                    "Access-Control-Allow-Origin": "*",
                    "Cross-Origin-Resource-Policy": "cross-origin",
                    "X-Content-Type-Options": "nosniff",
                    "Cache-Control": "private, max-age=300",
                    "Content-Security-Policy": "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' http: https: blob:; style-src 'unsafe-inline' http: https:; img-src http: https: data: blob:; font-src http: https: data:; media-src http: https: blob:; connect-src http: https:; worker-src 'none'; frame-src 'none'; base-uri http: https:; form-action 'none'",
                },
            )

    @app.get("/api/v1/presentations/{pid}")
    def read(pid: str, request: Request, number: int | None = None):
        with Session() as db:
            p = owned_presentation(db, pid, author(request, db))
            r = revision(db, p, number)
            return {
                "id": p.id,
                "title": p.title,
                "revision": r.number,
                "head": p.head,
                "revisionId": r.id,
                "document": r.document,
            }

    @app.post("/api/v1/presentations/{pid}/save")
    def write(pid: str, data: dict, request: Request):
        with Session.begin() as db:
            p = owned_presentation(db, pid, author(request, db, True), True)
            return save(
                db,
                p,
                data.get("baseRevision"),
                data.get("document"),
                data.get("message", "編輯簡報"),
            )

    @app.post("/api/v1/presentations/{pid}/manage")
    def manage(pid: str, data: dict, request: Request):
        with Session.begin() as db:
            p = owned_presentation(db, pid, author(request, db, True), True)
            if data.get("baseRevision") != p.head:
                raise DomainError("REVISION_CONFLICT", 409)
            if "title" in data:
                if (
                    not isinstance(data["title"], str)
                    or not 1 <= len(data["title"]) <= 200
                ):
                    raise DomainError("INVALID_TITLE")
                p.title = data["title"]
            if "archived" in data:
                p.archived = bool(data["archived"])
                if p.archived:
                    from .models import PresentationShare

                    for share in db.scalars(
                        select(PresentationShare)
                        .join(Revision)
                        .where(Revision.presentation_id == p.id)
                    ):
                        share.revoked_at = share.revoked_at or datetime.now(
                            timezone.utc
                        )
            return {
                **save(db, p, p.head, revision(db, p).document, "更新簡報管理資訊"),
                "archived": p.archived,
            }

    @app.post("/api/v1/presentations/{pid}/package")
    def package(pid: str, data: dict, request: Request):
        import re

        with Session() as db:
            p = owned_presentation(db, pid, author(request, db, True))
            d = checked(data.get("document") or revision(db, p).document)
            validate_assets(db, p.owner_id, pid, d)
            assets = {}
            total = 0
            for aid in set(re.findall(r"asset://([\w-]+)", json.dumps(d))):
                a = db.get(Asset, aid)
                total += len(a.data)
                if total > 50 * 1024 * 1024:
                    raise DomainError("ASSET_PACKAGE_TOO_LARGE", 413)
                assets[aid] = {
                    "name": a.name,
                    "mime": a.mime,
                    "base64": base64.b64encode(a.data).decode(),
                }
            return {"title": p.title, "document": d, "assets": assets}

    @app.get("/api/v1/presentations/{pid}/revisions")
    def revisions(pid: str, request: Request):
        with Session() as db:
            p = owned_presentation(db, pid, author(request, db))
            return [
                {
                    "number": r.number,
                    "id": r.id,
                    "message": r.message,
                    "createdAt": r.created_at.isoformat(),
                }
                for r in db.scalars(
                    select(Revision)
                    .where(Revision.presentation_id == p.id)
                    .order_by(Revision.number.desc())
                )
            ]

    @app.post("/api/v1/presentations/{pid}/restore")
    def restore(pid: str, data: dict, request: Request):
        with Session.begin() as db:
            p = owned_presentation(db, pid, author(request, db, True), True)
            return save(
                db,
                p,
                data.get("baseRevision"),
                revision(db, p, data.get("number")).document,
                "還原版本 " + str(data.get("number")),
            )

    @app.get("/api/v1/presentations/{pid}/snapshots")
    def snapshots(pid: str, request: Request):
        with Session() as db:
            owned_presentation(db, pid, author(request, db))
            return [
                {"id": s.id, "name": s.name, "revisionId": s.revision_id}
                for s in db.scalars(
                    select(NamedSnapshot).where(NamedSnapshot.presentation_id == pid)
                )
            ]

    @app.post("/api/v1/presentations/{pid}/snapshots")
    def snapshot(pid: str, data: dict, request: Request):
        with Session.begin() as db:
            p = owned_presentation(db, pid, author(request, db, True))
            name = data.get("name")
            if not isinstance(name, str) or not name.strip() or len(name) > 200:
                raise DomainError("INVALID_NAME")
            if db.scalar(
                select(NamedSnapshot).where(
                    NamedSnapshot.presentation_id == pid, NamedSnapshot.name == name
                )
            ):
                raise DomainError("NAME_EXISTS", 409)
            r = revision(db, p, data.get("number"))
            s = NamedSnapshot(presentation_id=pid, revision_id=r.id, name=name)
            db.add(s)
            db.flush()
            return {"id": s.id, "name": s.name, "revisionId": r.id}

    @app.get("/api/v1/assets")
    def assets(request: Request, presentationId: str | None = None):
        with Session() as db:
            owner = author(request, db)
            if presentationId:
                owned_presentation(db, presentationId, owner)
            return [
                {
                    "id": a.id,
                    "name": a.name,
                    "mime": a.mime,
                    "size": len(a.data),
                    "presentationId": a.presentation_id,
                    "url": asset_url(a.id),
                }
                for a in db.scalars(
                    select(Asset).where(
                        Asset.owner_id == owner,
                        Asset.staged_change_id.is_(None),
                        Asset.presentation_id.in_([presentationId])
                        if presentationId
                        else Asset.presentation_id.is_(None),
                    )
                )
            ]

    @app.post("/api/v1/assets", status_code=201)
    def upload(data: dict, request: Request):
        with Session.begin() as db:
            owner = author(request, db, True)
            pid = data.get("presentationId")
            if pid:
                owned_presentation(db, pid, owner)
            name = str(data.get("name", "asset"))[:200]
            mime = str(data.get("mime", "application/octet-stream"))
            if "\r" in mime or "\n" in mime:
                raise DomainError("INVALID_MIME")
            try:
                raw = base64.b64decode(data.get("base64", ""), validate=True)
            except (binascii.Error, ValueError, TypeError):
                raise DomainError("INVALID_ASSET")
            if not raw or len(raw) > 50 * 1024 * 1024:
                raise DomainError("ASSET_SIZE", 413)
            a = Asset(
                owner_id=owner,
                presentation_id=pid,
                name=name,
                mime=mime,
                hash=hashlib.sha256(raw).hexdigest(),
                data=raw,
            )
            db.add(a)
            db.flush()
            return {"id": a.id, "reference": "asset://" + a.id, "url": asset_url(a.id)}

    @app.get("/api/v1/asset-content/{aid}")
    def content(aid: str, expires: int, signature: str):
        expected = hmac.new(
            SIGNING_KEY, f"{aid}:{expires}".encode(), hashlib.sha256
        ).hexdigest()
        if expires < time.time() or not hmac.compare_digest(expected, signature):
            raise DomainError("ASSET_URL_EXPIRED", 403)
        with Session() as db:
            a = db.get(Asset, aid)
            if not a:
                raise DomainError("NOT_FOUND", 404)
            return Response(
                a.data,
                media_type=a.mime,
                headers={
                    "Access-Control-Allow-Origin": "*",
                    "X-Content-Type-Options": "nosniff",
                    "Content-Security-Policy": "sandbox",
                    "Cache-Control": "private, max-age=300",
                },
            )

    @app.post("/api/v1/assets/{aid}/manage")
    def asset_manage(aid: str, data: dict, request: Request):
        from .models import Classroom

        with Session.begin() as db:
            owner = author(request, db, True)
            asset = db.get(Asset, aid)
            if not asset or asset.owner_id != owner:
                raise DomainError("NOT_FOUND", 404)
            if data.get("delete"):
                reference = "asset://" + aid
                documents = [
                    r.document
                    for r in db.scalars(
                        select(Revision)
                        .join(Presentation)
                        .where(Presentation.owner_id == owner)
                    )
                ]
                documents += [
                    r.native_document
                    for r in db.scalars(
                        select(Classroom).where(Classroom.owner_id == owner)
                    )
                ]
                documents += [
                    c.document
                    for c in db.scalars(
                        select(ChangeSet)
                        .join(Presentation)
                        .where(
                            Presentation.owner_id == owner, ChangeSet.status == "draft"
                        )
                    )
                ]
                if any(reference in json.dumps(d) for d in documents):
                    raise DomainError("ASSET_REFERENCED", 409)
                db.delete(asset)
                return {"deleted": True}
            name = data.get("name")
            if not isinstance(name, str) or not 1 <= len(name) <= 200:
                raise DomainError("INVALID_NAME")
            asset.name = name
            return {"id": aid, "name": name}

    @app.post("/api/v1/presentations/{pid}/preview")
    def preview(pid: str, data: dict, request: Request):
        with Session() as db:
            p = owned_presentation(db, pid, author(request, db, True))
            d = checked(data.get("document") or revision(db, p).document)
            validate_assets(db, p.owner_id, pid, d)
            return render_document(d, str(request.base_url))

    @app.get("/api/v1/sessions/{sid}/native")
    def session_native(sid: str, request: Request):
        from .main import actor
        from .models import Classroom

        with Session() as db:
            actor(request, db, sid)
            r = db.get(Classroom, sid)
            return (
                render_document(
                    playback_document(r.native_document), str(request.base_url)
                )
                if r.native_document
                else None
            )

    @app.post("/api/v1/author-tokens")
    def token_create(data: dict, request: Request):
        with Session.begin() as db:
            owner = host(request, db, True)
            token = secrets.token_urlsafe(40)
            key = hashlib.sha256(token.encode()).hexdigest()
            db.add(
                ApiToken(
                    token_hash=key,
                    owner_id=owner,
                    name=str(data.get("name", "Agent"))[:100],
                    expires_at=datetime.now(timezone.utc) + timedelta(days=90),
                )
            )
            return {"id": key, "token": token, "expiresInDays": 90}

    @app.get("/api/v1/author-tokens")
    def tokens(request: Request):
        with Session() as db:
            owner = host(request, db)
            return [
                {
                    "id": t.token_hash,
                    "name": t.name,
                    "expiresAt": t.expires_at.isoformat(),
                }
                for t in db.scalars(select(ApiToken).where(ApiToken.owner_id == owner))
            ]

    @app.post("/api/v1/author-tokens/{tid}/revoke")
    @app.delete("/api/v1/author-tokens/{tid}")
    def revoke(tid: str, request: Request):
        with Session.begin() as db:
            owner = host(request, db, True)
            t = db.get(ApiToken, tid)
            if not t or t.owner_id != owner:
                raise DomainError("NOT_FOUND", 404)
            db.delete(t)
            return {"revoked": True}

    @app.post("/api/v1/presentations/{pid}/exports", status_code=202)
    def export(pid: str, data: dict, request: Request):
        from .models import ExportJob

        with Session.begin() as db:
            p = owned_presentation(db, pid, author(request, db, True))
            r = revision(db, p, data.get("number"))
            if r.document.get("runtime", {}).get("type") == "bundle":
                raise DomainError("BUNDLE_PDF_UNSUPPORTED", 400)
            queued = list(
                db.scalars(
                    select(ExportJob).where(
                        ExportJob.owner_id == p.owner_id,
                        ExportJob.status.in_(["queued", "running"]),
                    )
                )
            )
            if len(queued) >= 3:
                raise DomainError("EXPORT_LIMIT", 429)
            job = ExportJob(owner_id=p.owner_id, revision_id=r.id)
            db.add(job)
            db.flush()
            return {"id": job.id, "status": "queued", "revision": r.number}

    @app.get("/api/v1/exports/{jid}")
    def export_status(jid: str, request: Request):
        from .models import ExportJob

        with Session() as db:
            owner = author(request, db)
            job = db.get(ExportJob, jid)
            if not job or job.owner_id != owner:
                raise DomainError("NOT_FOUND", 404)
            return {"id": job.id, "status": job.status, "error": job.error}

    @app.get("/api/v1/exports/{jid}/download")
    def export_download(jid: str, request: Request):
        from .models import ExportJob

        with Session() as db:
            owner = author(request, db)
            job = db.get(ExportJob, jid)
            if not job or job.owner_id != owner:
                raise DomainError("NOT_FOUND", 404)
            if job.status != "complete":
                raise DomainError("EXPORT_NOT_READY", 409)
            return Response(
                job.result,
                media_type="application/pdf",
                headers={"Content-Disposition": 'attachment; filename="lectern.pdf"'},
            )

    def tool(db, owner, name, args):
        if name == "list_presentations":
            return [
                {"id": p.id, "title": p.title, "revision": p.head}
                for p in db.scalars(
                    select(Presentation).where(Presentation.owner_id == owner)
                )
            ]
        if name == "create_presentation":
            title = args.get("title", "Agent 簡報")
            if not isinstance(title, str) or not 1 <= len(title) <= 200:
                raise DomainError("INVALID_TITLE")
            d = checked(args.get("document") or empty_document())
            p = Presentation(id=uid(), owner_id=owner, title=title, head=1)
            validate_assets(db, owner, p.id, d)
            db.add(p)
            db.flush()
            db.add(
                Revision(
                    presentation_id=p.id, number=1, document=d, message="Agent 建立"
                )
            )
            return {"id": p.id, "revision": 1, "document": d}
        p = owned_presentation(db, args.get("presentationId"), owner, True)
        if name == "abort_change":
            name = "rollback_change"
        if name == "write_global_source":
            name = "set_global"
        if name == "read_global_source":
            d = revision(db, p, args.get("number")).document
            return {
                key: d.get(key)
                for key in ["globalCss", "globalJs", "theme", "pdfPolicy"]
            }
        if name == "list_revisions":
            return [
                {
                    "number": r.number,
                    "message": r.message,
                    "createdAt": r.created_at.isoformat(),
                }
                for r in db.scalars(
                    select(Revision)
                    .where(Revision.presentation_id == p.id)
                    .order_by(Revision.number.desc())
                )
            ]
        if name == "diff_revisions":
            import difflib

            before = json.dumps(
                revision(db, p, args.get("fromRevision")).document,
                ensure_ascii=False,
                indent=2,
            ).splitlines()
            after = json.dumps(
                revision(db, p, args.get("toRevision")).document,
                ensure_ascii=False,
                indent=2,
            ).splitlines()
            return {
                "diff": "\n".join(
                    difflib.unified_diff(
                        before, after, fromfile="before", tofile="after"
                    )
                )
            }
        if name == "preview_url":
            return {
                "url": "/presentations/" + p.id,
                "revision": p.head,
                "requiresAuthorLogin": True,
            }
        if name == "read_presentation":
            return {
                "id": p.id,
                "revision": p.head,
                "document": revision(db, p).document,
            }
        if name == "list_assets":
            return [
                {
                    "id": a.id,
                    "name": a.name,
                    "mime": a.mime,
                    "reference": "asset://" + a.id,
                }
                for a in db.scalars(select(Asset).where(Asset.owner_id == owner))
                if a.presentation_id in [None, p.id] and a.staged_change_id is None
            ]
        if name == "upload_asset":
            try:
                raw = base64.b64decode(args.get("base64", ""), validate=True)
            except (ValueError, binascii.Error):
                raise DomainError("INVALID_ASSET")
            if not raw or len(raw) > 50 * 1024 * 1024:
                raise DomainError("ASSET_TOO_LARGE", 413)
            mime = args.get("mime", "application/octet-stream")
            if not isinstance(mime, str) or "\n" in mime or "\r" in mime:
                raise DomainError("INVALID_MIME")
            change_id = args.get("changeId")
            if change_id:
                draft = db.get(ChangeSet, change_id)
                if (
                    not draft
                    or draft.presentation_id != p.id
                    or draft.status != "draft"
                    or datetime.now(timezone.utc) - draft.created_at
                    > timedelta(hours=24)
                ):
                    raise DomainError("CHANGE_NOT_FOUND", 404)
            a = Asset(
                owner_id=owner,
                staged_change_id=change_id,
                presentation_id=p.id,
                name=str(args.get("name", "asset"))[:200],
                mime=mime,
                hash=hashlib.sha256(raw).hexdigest(),
                data=raw,
            )
            db.add(a)
            db.flush()
            return {"id": a.id, "reference": "asset://" + a.id}
        if name == "restore_revision":
            return save(
                db,
                p,
                args.get("baseRevision"),
                revision(db, p, args.get("number")).document,
                "Agent 還原版本",
            )
        if name == "create_snapshot":
            snapname = args.get("name")
            if not isinstance(snapname, str) or not 1 <= len(snapname) <= 200:
                raise DomainError("INVALID_NAME")
            if db.scalar(
                select(NamedSnapshot).where(
                    NamedSnapshot.presentation_id == p.id,
                    NamedSnapshot.name == snapname,
                )
            ):
                raise DomainError("NAME_EXISTS", 409)
            r = revision(db, p, args.get("number"))
            snap = NamedSnapshot(presentation_id=p.id, revision_id=r.id, name=snapname)
            db.add(snap)
            db.flush()
            return {"id": snap.id, "revision": r.number}
        if name == "read_manifest":
            from .authoring import native_manifest

            return native_manifest(p.id, p.head, revision(db, p).document)
        if name == "read_slide_source":
            s = next(
                (
                    s
                    for s in revision(db, p).document["slides"]
                    if s["id"] == args.get("slideId")
                ),
                None,
            )
            if not s:
                raise DomainError("SLIDE_NOT_FOUND", 404)
            return s
        if name == "begin_change":
            if args.get("baseRevision") != p.head:
                raise DomainError("REVISION_CONFLICT", 409)
            draft = ChangeSet(
                presentation_id=p.id, base=p.head, document=revision(db, p).document
            )
            db.add(draft)
            db.flush()
            return {"changeId": draft.id, "baseRevision": p.head}
        if name in ["commit_change", "rollback_change", "apply_change"]:
            draft = db.scalar(
                select(ChangeSet)
                .where(
                    ChangeSet.id == args.get("changeId"),
                    ChangeSet.presentation_id == p.id,
                )
                .with_for_update()
            )
            if (
                not draft
                or draft.status != "draft"
                or datetime.now(timezone.utc) - draft.created_at > timedelta(hours=24)
            ):
                raise DomainError("CHANGE_NOT_FOUND", 404)
            if name == "rollback_change":
                for a in db.scalars(
                    select(Asset).where(Asset.staged_change_id == draft.id)
                ):
                    db.delete(a)
                draft.status = "rolled_back"
                return {"rolledBack": True}
            if name == "apply_change":
                draft.document = apply_operations(
                    draft.document, args.get("operations")
                )
                validate_assets(db, owner, p.id, draft.document, draft.id)
                return {"changeId": draft.id, "document": draft.document}
            for a in db.scalars(
                select(Asset).where(Asset.staged_change_id == draft.id)
            ):
                a.staged_change_id = None
            db.flush()
            result = save(
                db, p, draft.base, draft.document, args.get("message", "Agent 批次修改")
            )
            draft.status = "committed"
            return result
        operations = (
            args.get("operations") if name == "batch_edit" else [{**args, "type": name}]
        )
        d = apply_operations(revision(db, p).document, operations)
        return save(
            db, p, args.get("baseRevision"), d, args.get("message", "Agent " + name)
        )

    @app.post("/mcp")
    def mcp(data: dict, request: Request):
        id = data.get("id")
        method = data.get("method")
        try:
            with Session.begin() as db:
                owner = author(request, db, True)
                if method == "initialize":
                    result = {
                        "protocolVersion": "2025-03-26",
                        "capabilities": {"tools": {}},
                        "serverInfo": {"name": "lectern", "version": "0.2.0"},
                    }
                elif method == "notifications/initialized":
                    return Response(status_code=202)
                elif method == "tools/list":
                    names = [
                        "list_presentations",
                        "create_presentation",
                        "read_presentation",
                        "list_assets",
                        "upload_asset",
                        "restore_revision",
                        "create_snapshot",
                        "read_global_source",
                        "write_global_source",
                        "list_revisions",
                        "diff_revisions",
                        "preview_url",
                        "create_question",
                        "attach_interaction",
                        "abort_change",
                        "read_manifest",
                        "read_slide_source",
                        "begin_change",
                        "apply_change",
                        "commit_change",
                        "rollback_change",
                        "batch_edit",
                        "create_slide",
                        "duplicate_slide",
                        "delete_slide",
                        "move_slide",
                        "write_slide_source",
                        "detach_layout",
                        "set_theme",
                        "set_global",
                    ]
                    result = {
                        "tools": [
                            {
                                "name": n,
                                "description": n
                                + " — Native authoring; mutations require baseRevision or a changeId.",
                                "inputSchema": {
                                    "type": "object",
                                    "properties": {
                                        "presentationId": {"type": "string"},
                                        "baseRevision": {"type": "integer"},
                                        "changeId": {"type": "string"},
                                        "slideId": {"type": "string"},
                                        "source": {"type": "object"},
                                        "slide": {"type": "object"},
                                        "theme": {"type": "object"},
                                        "title": {"type": "string"},
                                        "document": {"type": "object"},
                                        "definition": {"type": "object"},
                                        "questionId": {"type": "string"},
                                        "index": {"type": "integer", "minimum": 0},
                                        "number": {"type": "integer", "minimum": 1},
                                        "fromRevision": {
                                            "type": "integer",
                                            "minimum": 1,
                                        },
                                        "toRevision": {"type": "integer", "minimum": 1},
                                        "name": {"type": "string"},
                                        "mime": {"type": "string"},
                                        "base64": {"type": "string"},
                                        "globalCss": {"type": "string"},
                                        "globalJs": {"type": "string"},
                                        "operations": {
                                            "type": "array",
                                            "items": {"type": "object"},
                                        },
                                    },
                                    "required": []
                                    if n
                                    in ["list_presentations", "create_presentation"]
                                    else ["presentationId"],
                                    "additionalProperties": True,
                                },
                            }
                            for n in names
                        ]
                    }
                elif method == "tools/call":
                    params = data.get("params", {})
                    value = tool(
                        db, owner, params.get("name"), params.get("arguments", {})
                    )
                    result = {
                        "content": [
                            {
                                "type": "text",
                                "text": json.dumps(value, ensure_ascii=False),
                            }
                        ]
                    }
                else:
                    return {
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": {"code": -32601, "message": "Method not found"},
                    }
            return {"jsonrpc": "2.0", "id": id, "result": result}
        except DomainError as e:
            return {
                "jsonrpc": "2.0",
                "id": id,
                "error": {"code": -32000, "message": e.code},
            }
        except (KeyError, TypeError, ValueError):
            return {
                "jsonrpc": "2.0",
                "id": id,
                "error": {"code": -32602, "message": "Invalid params"},
            }

    @app.post("/api/v1/presentations/{pid}/operations")
    def operations(pid: str, data: dict, request: Request):
        with Session.begin() as db:
            return tool(
                db,
                author(request, db, True),
                "batch_edit",
                {**data, "presentationId": pid},
            )
