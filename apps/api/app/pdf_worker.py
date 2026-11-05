"""Separate cookie-free Chromium export worker. Runs with `python -m app.pdf_worker`."""

import base64, io, json, os, re, time, signal, subprocess, sys, tempfile
from contextlib import ExitStack
from datetime import datetime, timezone, timedelta
from pathlib import Path
from sqlalchemy import select
from playwright.sync_api import sync_playwright
from pypdf import PdfReader, PdfWriter
from .db import Session
from .models import ExportJob, Revision, Asset


def render_pdf(document, assets):
    text = json.dumps(document)

    def inline(match):
        asset = assets.get(match[1])
        if not asset:
            raise ValueError("ASSET_MISSING")
        return "data:" + asset[0] + ";base64," + base64.b64encode(asset[1]).decode()

    d = json.loads(re.sub(r"asset://([\w-]+)", inline, text))
    if (
        sum(
            (
                s.get("revealSteps", 0) + 1
                if s.get("pdfPolicy", d.get("pdfPolicy")) == "every_step"
                else 1
            )
            for s in d["slides"]
        )
        > 1000
    ):
        raise ValueError("PDF_PAGE_LIMIT")
    writer = PdfWriter()
    with sync_playwright() as pw, ExitStack() as cleanup:
        browser = pw.chromium.launch(
            executable_path=os.environ.get("CHROMIUM_PATH") or None,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        cleanup.callback(browser.close)
        context = browser.new_context(
            viewport={"width": 1920, "height": 1080}, service_workers="block"
        )
        cleanup.callback(context.close)
        # User source is trusted, but exports cannot access private networks or credentials.
        context.route("**/*", lambda route: route.abort())
        page = context.new_page()
        page.set_default_timeout(15000)
        page.emulate_media(media="screen")
        runtime = Path(__file__).with_name("native_runtime.js").read_text()
        font_dir = Path(os.environ.get("NATIVE_FONT_DIR", "/opt/native-font/files"))
        font_css = ""
        css_path = font_dir.parent / "400.css"
        if css_path.exists():
            font_css = css_path.read_text()
            font_css = re.sub(
                r"url\(([^)]+)\)",
                lambda m: (
                    "url(data:font/woff2;base64,"
                    + base64.b64encode(
                        (font_dir.parent / m[1].strip("'\"")).read_bytes()
                    ).decode()
                    + ")"
                ),
                font_css,
            )
        page.set_content(
            "<html><head><style>"
            + font_css
            + Path(__file__).with_name("native_base.css").read_text()
            + "</style>"
            + "".join(
                '<style id="' + key + '-style"></style>'
                for key in ["global", "theme", "layout", "slide"]
            )
            + '</head><body><main id="slide"></main></body></html>'
        )
        page.add_script_tag(content=runtime)
        page.evaluate(
            "d=>{window.paint=lecternBoot(d,'export',m=>{if(m.type==='error')throw Error(m.message)})}",
            d,
        )
        for slide in d["slides"]:
            steps = (
                range(slide.get("revealSteps", 0) + 1)
                if slide.get("pdfPolicy", d.get("pdfPolicy", "final")) == "every_step"
                else [slide.get("revealSteps", 0)]
            )
            for step in steps:
                page.evaluate(
                    "position=>paint({position,classroom:{}})",
                    {"slideId": slide["id"], "revealStep": step},
                )
                page.evaluate(
                    """async()=>{await document.fonts.ready;await Promise.all([...document.images].map(i=>i.complete?Promise.resolve():new Promise(r=>{i.onload=r;i.onerror=r})));if([...document.images].some(i=>!i.naturalWidth))throw Error('IMAGE_UNAVAILABLE: upload image to asset library');await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))}"""
                )
                content = page.pdf(
                    width="1920px",
                    height="1080px",
                    print_background=True,
                    prefer_css_page_size=False,
                )
                for pdf_page in PdfReader(io.BytesIO(content)).pages:
                    writer.add_page(pdf_page)
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def render_bounded(document, assets):
    with tempfile.TemporaryDirectory() as folder:
        source = Path(folder) / "source.json"
        target = Path(folder) / "result.pdf"
        source.write_text(
            json.dumps(
                {
                    "document": document,
                    "assets": {
                        key: [mime, base64.b64encode(content).decode()]
                        for key, (mime, content) in assets.items()
                    },
                }
            )
        )
        process = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "app.pdf_worker",
                "--render",
                str(source),
                str(target),
            ],
            start_new_session=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        try:
            _, error = process.communicate(timeout=90)
        except subprocess.TimeoutExpired:
            raise ValueError("EXPORT_TIMEOUT")
        finally:
            # Also stop surviving descendants after a failed render or interruption.
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.communicate()
        if process.returncode:
            raise ValueError(error.decode(errors="replace")[-500:])
        return target.read_bytes()


def run_one():
    from .models import now, ChangeSet

    with Session.begin() as db:
        for draft in db.scalars(
            select(ChangeSet)
            .where(
                ChangeSet.status == "draft",
                ChangeSet.created_at < datetime.now(timezone.utc) - timedelta(hours=24),
            )
            .with_for_update(skip_locked=True)
        ):
            for asset in db.scalars(
                select(Asset).where(Asset.staged_change_id == draft.id)
            ):
                db.delete(asset)
            draft.status = "expired"
        for stale in db.scalars(
            select(ExportJob)
            .where(
                ExportJob.status == "running",
                ExportJob.started_at
                < datetime.now(timezone.utc) - timedelta(minutes=3),
            )
            .with_for_update(skip_locked=True)
        ):
            stale.status = "failed"
            stale.error = "WORKER_INTERRUPTED: retry export"
        job = db.scalar(
            select(ExportJob)
            .where(ExportJob.status == "queued")
            .order_by(ExportJob.created_at)
            .with_for_update(skip_locked=True)
        )
        if not job:
            return False
        job.status = "running"
        job.started_at = now()
        jid = job.id
        document = db.get(Revision, job.revision_id).document
        ids = set(re.findall(r"asset://([\w-]+)", json.dumps(document)))
        assets = {
            a.id: (a.mime, a.data)
            for a in db.scalars(select(Asset).where(Asset.id.in_(ids)))
        }
    try:
        content = render_bounded(document, assets)
        with Session.begin() as db:
            job = db.get(ExportJob, jid)
            job.result = content
            job.status = "complete"
    except Exception as error:
        with Session.begin() as db:
            job = db.get(ExportJob, jid)
            job.status = "failed"
            job.error = str(error)[:500]
    return True


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--render":
        data = json.loads(Path(sys.argv[2]).read_text())
        Path(sys.argv[3]).write_bytes(
            render_pdf(
                data["document"],
                {
                    key: (mime, base64.b64decode(content))
                    for key, (mime, content) in data["assets"].items()
                },
            )
        )
    else:
        while True:
            if not run_one():
                time.sleep(2)
