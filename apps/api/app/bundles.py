"""Immutable static bundles, validated in memory and served by scoped capabilities."""

import base64
import hashlib
import hmac
import io
import json
import mimetypes
import re
import stat
import time
import zipfile
from pathlib import PurePosixPath, Path
from urllib.parse import quote

from .domain import DomainError

MAX_ZIP = 25 * 1024 * 1024
MAX_EXPANDED = 50 * 1024 * 1024
MAX_FILES = 2000


def safe_path(name):
    if not isinstance(name, str) or not name or "\\" in name or "\x00" in name:
        raise DomainError("INVALID_BUNDLE_PATH")
    path = PurePosixPath(name)
    if (
        path.is_absolute()
        or any(p in ("..", ".", "") for p in name.split("/"))
        or ":" in name
    ):
        raise DomainError("INVALID_BUNDLE_PATH")
    return name


def inspect_bundle(data, verify_contents=True):
    if not data or len(data) > MAX_ZIP:
        raise DomainError("BUNDLE_SIZE", 413)
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            files = {}
            total = 0
            entries = archive.infolist()
            if len(entries) > MAX_FILES:
                raise DomainError("BUNDLE_FILE_LIMIT", 413)
            for item in entries:
                safe_path(item.orig_filename.rstrip("/"))
                mode = item.external_attr >> 16
                if stat.S_ISLNK(mode) or item.flag_bits & 1:
                    raise DomainError("INVALID_BUNDLE_FILE")
                if item.is_dir():
                    continue
                total += item.file_size
                if total > MAX_EXPANDED or item.file_size > MAX_ZIP:
                    raise DomainError("BUNDLE_EXPANDED_SIZE", 413)
                if item.filename in files:
                    raise DomainError("DUPLICATE_BUNDLE_PATH")
                files[item.filename] = (
                    archive.read(item)
                    if verify_contents or item.filename.endswith("lectern.json")
                    else b""
                )
    except (zipfile.BadZipFile, RuntimeError, NotImplementedError, OSError, EOFError):
        raise DomainError("INVALID_ZIP")
    configs = [
        name
        for name in files
        if name == "lectern.json" or name.endswith("/lectern.json")
    ]
    config = {}
    if configs:
        if len(configs) != 1:
            raise DomainError("AMBIGUOUS_BUNDLE_ENTRY")
        try:
            config = json.loads(files[configs[0]])
            if not isinstance(config, dict):
                raise ValueError()
        except (ValueError, UnicodeDecodeError):
            raise DomainError("INVALID_BUNDLE_CONFIG")
        root = str(PurePosixPath(configs[0]).parent)
        root = "" if root == "." else root + "/"
        entry = root + safe_path(config.get("entry", "index.html"))
    else:
        candidates = [
            name
            for name in files
            if name == "index.html" or name.endswith("/index.html")
        ]
        if "index.html" in candidates:
            entry = "index.html"
        elif len(candidates) == 1:
            entry = candidates[0]
        else:
            raise DomainError(
                "AMBIGUOUS_BUNDLE_ENTRY" if candidates else "BUNDLE_ENTRY_MISSING"
            )
        root = str(PurePosixPath(entry).parent)
        root = "" if root == "." else root + "/"
    if entry not in files or not entry.endswith(".html"):
        raise DomainError("BUNDLE_ENTRY_MISSING")
    if (
        type(config.get("protocolVersion", 1)) is not int
        or config.get("protocolVersion", 1) != 1
    ):
        raise DomainError("UNSUPPORTED_BUNDLE_PROTOCOL")
    canvas = config.get("canvas", {"width": 1920, "height": 1080})
    if not isinstance(canvas, dict) or any(
        type(canvas.get(k)) is not int or not 320 <= canvas[k] <= 7680
        for k in ("width", "height")
    ):
        raise DomainError("INVALID_CANVAS")
    slides = config.get("slides")
    if slides is None:
        count = config.get("slideCount")
        if count is not None and (type(count) is not int or not 1 <= count <= 1000):
            raise DomainError("INVALID_SLIDES")
        # Unknown generic decks expose keyboard steps, never an invented slide count.
        slides = (
            [{"id": f"slide-{i + 1}", "revealSteps": 0} for i in range(count)]
            if count
            else [{"id": "web", "revealSteps": 1000}]
        )
    if not isinstance(slides, list) or not 1 <= len(slides) <= 1000:
        raise DomainError("INVALID_SLIDES")
    seen = set()
    for slide in slides:
        if (
            not isinstance(slide, dict)
            or not isinstance(slide.get("id"), str)
            or not re.fullmatch(r"[\w-]{1,100}", slide["id"])
            or slide["id"] in seen
        ):
            raise DomainError("INVALID_SLIDE_ID")
        seen.add(slide["id"])
        step = slide.setdefault("revealSteps", 0)
        if type(step) is not int or not 0 <= step <= 1000:
            raise DomainError("INVALID_REVEAL")
    slides = [{"id": s["id"], "revealSteps": s["revealSteps"]} for s in slides]
    keyboard = config.get("keyboard", {"next": "ArrowRight", "previous": "ArrowLeft"})
    if not isinstance(keyboard, dict) or any(
        keyboard.get(k)
        not in ["ArrowRight", "ArrowLeft", "PageDown", "PageUp", "Enter", " "]
        for k in ("next", "previous")
    ):
        raise DomainError("INVALID_BUNDLE_CONFIG")
    return {
        "entry": entry,
        "root": root,
        "canvas": canvas,
        "slides": slides,
        "protocolVersion": 1,
        "keyboard": keyboard,
        "slideCountKnown": "slides" in config or "slideCount" in config,
    }


def bundle_url(aid):
    from .authoring import SIGNING_KEY

    expires = int(time.time()) + 3600
    signature = hmac.new(
        SIGNING_KEY, f"bundle:{aid}:{expires}".encode(), hashlib.sha256
    ).hexdigest()
    return f"/api/v1/bundle-runtime/{aid}/{expires}/{signature}/"


def verify_url(aid, expires, signature):
    from .authoring import SIGNING_KEY

    expected = hmac.new(
        SIGNING_KEY, f"bundle:{aid}:{expires}".encode(), hashlib.sha256
    ).hexdigest()
    if expires < time.time() or not hmac.compare_digest(expected, signature):
        raise DomainError("ASSET_URL_EXPIRED", 403)


def bundle_document(aid, metadata):
    return {
        "schemaVersion": 1,
        "canvas": metadata["canvas"],
        "globalCss": "",
        "globalJs": "",
        "theme": {"name": "Web Bundle", "css": "", "js": "", "layouts": []},
        "pdfPolicy": "final",
        "runtime": {"type": "bundle", "asset": "asset://" + aid, **metadata},
        "slides": [
            {**s, "html": "", "css": "", "js": "", "questions": []}
            for s in metadata["slides"]
        ],
    }


def serve_file(data, name, prefix, root=""):
    safe_path(name)
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            content = archive.read(name)
            names = set(archive.namelist())
    except (KeyError, zipfile.BadZipFile):
        raise DomainError("NOT_FOUND", 404)
    extension = PurePosixPath(name).suffix.lower()
    mime = {
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".css": "text/css",
        ".html": "text/html",
        ".svg": "image/svg+xml",
        ".json": "application/json",
        ".wasm": "application/wasm",
    }.get(extension, mimetypes.guess_type(name)[0] or "application/octet-stream")
    if extension in (".html", ".js", ".mjs", ".css"):
        try:
            text = content.decode("utf-8")
        except UnicodeDecodeError:
            raise DomainError("INVALID_BUNDLE_ENCODING")

        # Build outputs commonly use root-relative URLs. Scope them to the bundle root.
        def scoped(match):
            candidate = root + match[2].split("?")[0].split("#")[0]
            template_prefix = candidate.split("${")[0]
            exists = candidate in names or (
                template_prefix.endswith("/")
                and any(n.startswith(template_prefix) for n in names)
            )
            return match[1] + prefix + root + match[2] if exists else match[0]

        text = re.sub(r"""(["'`(])/(?!/)([^\s"'`)<]*)""", scoped, text)
        if extension == ".html":
            # Valid HTML may use unquoted resource attributes as well.
            text = re.sub(
                r"""(\b(?:src|href|poster)\s*=\s*)/(?!/)([^\s"'`=<>]+)""",
                scoped,
                text,
                flags=re.I,
            )
            metadata = inspect_bundle(data, verify_contents=False)
            bridge = (
                Path(__file__)
                .with_name("bundle_runtime.js")
                .read_text(encoding="utf-8")
            )
            boot = (
                "<script>window.__lecternBundle="
                + json.dumps(metadata).replace("<", "\\u003c")
                + ";"
                + bridge
                + "</script>"
            )
            # Preserve relative nested HTML URLs and initialize before deferred modules.
            text = re.sub(r"<base\b[^>]*>", "", text, flags=re.I)
            folder = str(PurePosixPath(name).parent)
            base = (
                '<base href="'
                + prefix
                + (quote(folder) + "/" if folder != "." else "")
                + '">'
            )
            injection = base + boot
            match = re.search(r"<head\b[^>]*>", text, re.I)
            text = (
                text[: match.end()] + injection + text[match.end() :]
                if match
                else injection + text
            )
        content = text.encode()
    return content, mime
