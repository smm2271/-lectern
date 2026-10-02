"""Native source authoring and immutable, optimistic revision transactions."""

import base64, copy, hashlib, hmac, json, os, re, secrets, time
from datetime import datetime, timezone
from sqlalchemy import select
from .models import (
    Presentation,
    Revision,
    NamedSnapshot,
    ChangeSet,
    Asset,
    ApiToken,
    uid,
)
from .domain import DomainError

SIGNING_KEY = os.environ.get("ASSET_SIGNING_KEY", secrets.token_hex(32)).encode()


def empty_document():
    return {
        "schemaVersion": 1,
        "canvas": {"width": 1920, "height": 1080},
        "globalCss": "",
        "globalJs": "",
        "theme": {"name": "預設", "css": "", "js": "", "layouts": []},
        "pdfPolicy": "final",
        "slides": [
            {
                "id": uid(),
                "title": "第一頁",
                "html": "<h1>開始你的簡報</h1>",
                "css": "h1{font-size:88px;margin:120px}",
                "js": "",
                "revealSteps": 0,
                "reveal": [],
                "layoutId": None,
                "bindings": {},
                "questions": [],
            }
        ],
    }


def checked(document):
    d = copy.deepcopy(document)
    if not isinstance(d, dict) or d.get("schemaVersion") != 1:
        raise DomainError("INVALID_DOCUMENT")
    runtime = d.get("runtime")
    if runtime is None:
        d.pop("runtime", None)
    if runtime is not None:
        from .bundles import safe_path

        if (
            not isinstance(runtime, dict)
            or runtime.get("type") != "bundle"
            or not isinstance(runtime.get("asset"), str)
            or not re.fullmatch(r"asset://[\w-]+", runtime.get("asset", ""))
            or runtime.get("protocolVersion") != 1
        ):
            raise DomainError("INVALID_BUNDLE_CONFIG")
        safe_path(runtime.get("entry"))
        if not isinstance(runtime.get("root", ""), str):
            raise DomainError("INVALID_BUNDLE_CONFIG")
        if runtime.get("root"):
            safe_path(runtime["root"].rstrip("/"))
        if not isinstance(d.get("slides"), list) or any(
            not isinstance(s, dict) for s in d["slides"]
        ):
            raise DomainError("INVALID_SLIDES")
        if runtime.get("slides") != [
            {"id": s.get("id"), "revealSteps": s.get("revealSteps", 0)}
            for s in d.get("slides", [])
        ]:
            raise DomainError("INVALID_BUNDLE_CONFIG")
        canvas = d.get("canvas")
        if not isinstance(canvas, dict) or any(
            type(canvas.get(k)) is not int or not 320 <= canvas[k] <= 7680
            for k in ("width", "height")
        ):
            raise DomainError("INVALID_CANVAS")
    elif d.get("canvas") != {"width": 1920, "height": 1080}:
        raise DomainError("INVALID_CANVAS")
    d.setdefault("theme", {"name": "預設", "css": "", "js": "", "layouts": []})
    d.setdefault("pdfPolicy", "final")
    d.setdefault("globalCss", "")
    d.setdefault("globalJs", "")
    slides = d.get("slides")
    if not isinstance(slides, list) or not 1 <= len(slides) <= 1000:
        raise DomainError("INVALID_SLIDES")
    from .domain import PollDefinition

    bank = d.get("questionBank", [])
    if not isinstance(bank, list):
        raise DomainError("INVALID_QUESTION_BANK")
    try:
        if len({q["id"] for q in bank}) != len(bank):
            raise ValueError()
        for q in bank:
            q["definition"] = PollDefinition.model_validate(
                q["definition"]
            ).model_dump()
    except (ValueError, KeyError, TypeError):
        raise DomainError("INVALID_QUESTION_BANK")
    ids = set()
    for slide in slides:
        if (
            not isinstance(slide, dict)
            or not isinstance(slide.get("id"), str)
            or not re.fullmatch(r"[\w-]{1,100}", slide["id"])
            or slide["id"] in ids
        ):
            raise DomainError("INVALID_SLIDE_ID")
        ids.add(slide["id"])
        for key, value in [
            ("html", ""),
            ("css", ""),
            ("js", ""),
            ("revealSteps", 0),
            ("reveal", []),
            ("bindings", {}),
            ("layoutId", None),
        ]:
            slide.setdefault(key, value)
        if not isinstance(slide.get("bindings", {}), dict) or not isinstance(
            slide.get("questions", []), list
        ):
            raise DomainError("INVALID_SLIDE")
        try:
            slide["questions"] = [
                PollDefinition.model_validate(q).model_dump()
                for q in slide.get("questions", [])
            ]
        except ValueError:
            raise DomainError("INVALID_QUESTION")
        if not isinstance(slide.get("reveal", []), list):
            raise DomainError("INVALID_REVEAL")
        for k in ["html", "css", "js"]:
            if not isinstance(slide.get(k, ""), str):
                raise DomainError("INVALID_SOURCE")
        step = slide.get("revealSteps", 0)
        if isinstance(step, bool) or not isinstance(step, int) or not 0 <= step <= 1000:
            raise DomainError("INVALID_REVEAL")
        for group in slide.get("reveal", []):
            if not isinstance(group, dict):
                raise DomainError("INVALID_REVEAL")
            group.setdefault("enter", 0)
            if (
                not isinstance(group.get("selector"), str)
                or not isinstance(group.get("enter", 0), int)
                or not 0 <= group.get("enter", 0) <= step
            ):
                raise DomainError("INVALID_REVEAL")
            if group.get("exit") is not None and (
                not isinstance(group["exit"], int)
                or not group.get("enter", 0) < group["exit"] <= step
            ):
                raise DomainError("INVALID_REVEAL")
        if slide.get("pdfPolicy", d.get("pdfPolicy", "final")) not in [
            "final",
            "every_step",
        ]:
            raise DomainError("INVALID_PDF_POLICY")
    theme = d.get("theme", {})
    if not isinstance(theme, dict) or not isinstance(theme.get("layouts", []), list):
        raise DomainError("INVALID_THEME")
    for key in ["css", "js"]:
        if not isinstance(theme.get(key, ""), str):
            raise DomainError("INVALID_THEME")
    layouts = theme.get("layouts", [])
    if any(not isinstance(x, dict) for x in layouts):
        raise DomainError("INVALID_LAYOUT")
    if len({x.get("id") for x in layouts}) != len(layouts):
        raise DomainError("DUPLICATE_LAYOUT")
    for x in layouts:
        if not isinstance(x.get("id"), str):
            raise DomainError("INVALID_LAYOUT")
        for k in ["html", "css", "js"]:
            if not isinstance(x.get(k, ""), str):
                raise DomainError("INVALID_LAYOUT")
    for slide in slides:
        if slide.get("layoutId") and not any(
            x["id"] == slide["layoutId"] for x in layouts
        ):
            raise DomainError("LAYOUT_NOT_FOUND")
    for k in ["globalCss", "globalJs"]:
        if not isinstance(d.get(k, ""), str):
            raise DomainError("INVALID_SOURCE")
    if len(json.dumps(d).encode()) > 8 * 1024 * 1024:
        raise DomainError("DOCUMENT_TOO_LARGE", 413)
    return d


def owned_presentation(db, pid, owner, lock=False):
    p = db.scalar(
        select(Presentation)
        .where(Presentation.id == pid, Presentation.owner_id == owner)
        .with_for_update()
        if lock
        else select(Presentation).where(
            Presentation.id == pid, Presentation.owner_id == owner
        )
    )
    if not p:
        raise DomainError("NOT_FOUND", 404)
    return p


def revision(db, p, number=None):
    r = db.scalar(
        select(Revision).where(
            Revision.presentation_id == p.id,
            Revision.number == (p.head if number is None else number),
        )
    )
    if not r:
        raise DomainError("REVISION_NOT_FOUND", 404)
    return r


def validate_assets(db, owner, pid, document, change_id=None):
    for aid in set(re.findall(r"asset://([\w-]+)", json.dumps(document))):
        a = db.get(Asset, aid)
        if (
            not a
            or a.owner_id != owner
            or a.presentation_id not in [None, pid]
            or (a.staged_change_id is not None and a.staged_change_id != change_id)
        ):
            raise DomainError("ASSET_FORBIDDEN", 403)

    if document.get("runtime", {}).get("type") == "bundle":
        from .bundles import inspect_bundle

        runtime = document["runtime"]
        a = db.get(Asset, runtime["asset"].removeprefix("asset://"))
        if a.mime != "application/zip":
            raise DomainError("INVALID_BUNDLE_FILE")
        metadata = inspect_bundle(a.data)
        if (
            any(
                runtime.get(k) != metadata[k]
                for k in (
                    "entry",
                    "root",
                    "canvas",
                    "slides",
                    "protocolVersion",
                    "keyboard",
                    "slideCountKnown",
                )
            )
            or document["canvas"] != metadata["canvas"]
        ):
            raise DomainError("INVALID_BUNDLE_CONFIG")


def save(db, p, base, document, message):
    if isinstance(base, bool) or not isinstance(base, int) or base != p.head:
        raise DomainError("REVISION_CONFLICT", 409)
    d = checked(document)
    validate_assets(db, p.owner_id, p.id, d)
    p.head += 1
    r = Revision(
        presentation_id=p.id, number=p.head, document=d, message=str(message)[:500]
    )
    db.add(r)
    db.flush()
    return {
        "id": p.id,
        "revision": p.head,
        "revisionId": r.id,
        "document": d,
        "title": p.title,
    }


def materialize(slide, theme):
    s = copy.deepcopy(slide)
    if s.get("layoutId"):
        layout = next(x for x in theme.get("layouts", []) if x["id"] == s["layoutId"])
        html = layout.get("html", "")
        for name, value in s.get("bindings", {}).items():
            html = html.replace("{{" + name + "}}", str(value))
        html = html.replace("{{content}}", s.get("html", ""))
        s["html"] = html
        s["css"] = layout.get("css", "") + "\n" + s.get("css", "")
        # Keep the two source scopes and both cleanup functions when detaching.
        sources = json.dumps([layout.get("js", ""), s.get("js", "")])
        s["js"] = (
            "const cleanups=[];for(const code of "
            + sources
            + ") {const fn=new Function('presentation','classroom',code)(presentation,classroom);if(typeof fn==='function')cleanups.push(fn)}return ()=>{for(const fn of cleanups)fn()}"
        )
    return s


def apply_operations(document, operations):
    d = copy.deepcopy(document)
    if not isinstance(operations, list) or len(operations) > 100:
        raise DomainError("INVALID_BATCH")
    for op in operations:
        typ = op.get("type")
        s = next((x for x in d["slides"] if x["id"] == op.get("slideId")), None)
        if typ == "create_slide":
            x = copy.deepcopy(empty_document()["slides"][0])
            x.update(op.get("slide", {}))
            x["id"] = op.get("id", uid())
            d["slides"].append(x)
        elif typ == "write_slide_source":
            if not s:
                raise DomainError("SLIDE_NOT_FOUND", 404)
            s.update(
                {
                    k: v
                    for k, v in op.get("source", {}).items()
                    if k
                    in [
                        "html",
                        "css",
                        "js",
                        "title",
                        "reveal",
                        "revealSteps",
                        "layoutId",
                        "bindings",
                        "pdfPolicy",
                        "questions",
                    ]
                }
            )
        elif typ == "duplicate_slide":
            if not s:
                raise DomainError("SLIDE_NOT_FOUND", 404)
            x = copy.deepcopy(s)
            x["id"] = uid()
            d["slides"].insert(d["slides"].index(s) + 1, x)
        elif typ == "delete_slide":
            if not s:
                raise DomainError("SLIDE_NOT_FOUND", 404)
            d["slides"].remove(s)
        elif typ == "move_slide":
            if (
                not s
                or not isinstance(op.get("index"), int)
                or not 0 <= op["index"] < len(d["slides"])
            ):
                raise DomainError("INVALID_POSITION")
            d["slides"].remove(s)
            d["slides"].insert(op["index"], s)
        elif typ == "detach_layout":
            if not s:
                raise DomainError("SLIDE_NOT_FOUND", 404)
            resolved = materialize(s, d.get("theme", {}))
            s.update(resolved)
            s["layoutId"] = None
            s["bindings"] = {}
        elif typ == "create_question":
            from .domain import PollDefinition

            try:
                definition = PollDefinition.model_validate(
                    op.get("definition")
                ).model_dump()
            except ValueError:
                raise DomainError("INVALID_QUESTION")
            d.setdefault("questionBank", []).append(
                {"id": op.get("questionId", uid()), "definition": definition}
            )
        elif typ == "attach_interaction":
            question = next(
                (
                    q
                    for q in d.get("questionBank", [])
                    if q["id"] == op.get("questionId")
                ),
                None,
            )
            if not s or not question:
                raise DomainError("QUESTION_NOT_FOUND", 404)
            s.setdefault("questions", []).append(copy.deepcopy(question["definition"]))
        elif typ == "set_theme":
            d["theme"] = copy.deepcopy(op["theme"])
        elif typ == "set_global":
            for k in ["globalCss", "globalJs", "pdfPolicy"]:
                if k in op:
                    d[k] = op[k]
        else:
            raise DomainError("INVALID_OPERATION")
    return checked(d)


def asset_url(aid):
    expires = int(time.time()) + 3600
    signature = hmac.new(
        SIGNING_KEY, f"{aid}:{expires}".encode(), hashlib.sha256
    ).hexdigest()
    return f"/api/v1/asset-content/{aid}?expires={expires}&signature={signature}"


def render_document(document, origin):
    d = copy.deepcopy(document)
    if d.get("runtime", {}).get("type") == "bundle":
        from .bundles import bundle_url
        from urllib.parse import quote

        d["runtime"]["url"] = bundle_url(
            d["runtime"]["asset"].removeprefix("asset://")
        ) + quote(d["runtime"]["entry"])
    text = json.dumps(d)
    text = re.sub(r"asset://([\w-]+)", lambda m: asset_url(m[1]), text)
    return json.loads(text)


def native_manifest(pid, number, document):
    return {
        "schemaVersion": 1,
        "id": pid,
        "revision": str(number),
        "slides": [
            {"id": s["id"], "revealSteps": s.get("revealSteps", 0)}
            for s in document["slides"]
        ],
        "capabilities": {
            "goto": True,
            "reveal": True,
            "audienceRender": True,
            "annotation": document.get("runtime", {}).get("type") != "bundle",
        },
    }


def import_assets(db, owner, pid, document, packed):
    """Import a portable JSON package or copy an owner's existing scoped assets."""
    text = json.dumps(document)
    mapping = {}
    total = 0
    if not isinstance(packed, dict):
        raise DomainError("INVALID_ASSET_PACKAGE")
    for aid in set(re.findall(r"asset://([\w-]+)", text)):
        if aid in packed:
            item = packed[aid]
            try:
                data = base64.b64decode(item["base64"], validate=True)
            except (KeyError, TypeError, ValueError):
                raise DomainError("INVALID_ASSET_PACKAGE")
            mime = item.get("mime", "application/octet-stream")
            name = str(item.get("name", "asset"))[:200]
            if not isinstance(mime, str) or "\r" in mime or "\n" in mime:
                raise DomainError("INVALID_MIME")
        else:
            old = db.get(Asset, aid)
            if not old or old.owner_id != owner or old.staged_change_id is not None:
                raise DomainError("ASSET_FORBIDDEN", 403)
            if old.presentation_id is None:
                continue
            data = old.data
            mime = old.mime
            name = old.name
        total += len(data)
        if not data or total > 50 * 1024 * 1024:
            raise DomainError("ASSET_PACKAGE_TOO_LARGE", 413)
        asset = Asset(
            id=uid(),
            owner_id=owner,
            presentation_id=pid,
            name=name,
            mime=mime,
            hash=hashlib.sha256(data).hexdigest(),
            data=data,
        )
        db.add(asset)
        mapping[aid] = asset.id
    db.flush()
    return json.loads(
        re.sub(
            r"asset://([\w-]+)", lambda m: "asset://" + mapping.get(m[1], m[1]), text
        )
    )


def playback_document(document):
    # The runtime needs source, not hidden question definitions or quiz answers.
    if document is None:
        return None
    d = copy.deepcopy(document)
    d.pop("questionBank", None)
    for slide in d["slides"]:
        slide.pop("questions", None)
    return d
