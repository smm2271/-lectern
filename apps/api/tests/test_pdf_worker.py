import subprocess
import sys
from pathlib import Path
from unittest.mock import Mock

import pytest

from app import pdf_worker
from app.authoring import empty_document


@pytest.mark.parametrize("failure", ["context", "page", "render", "close"])
def test_render_closes_browser_after_failure(monkeypatch, failure):
    browser = Mock()
    context = browser.new_context.return_value
    page = context.new_page.return_value
    playwright = Mock()
    playwright.__enter__ = Mock(return_value=playwright)
    playwright.__exit__ = Mock(return_value=False)
    playwright.chromium.launch.return_value = browser
    monkeypatch.setattr(pdf_worker, "sync_playwright", lambda: playwright)
    monkeypatch.setenv("NATIVE_FONT_DIR", "/nonexistent/font/files")
    if failure == "context":
        browser.new_context.side_effect = RuntimeError("context failed")
    elif failure == "page":
        context.new_page.side_effect = RuntimeError("page failed")
    elif failure == "render":
        page.evaluate.side_effect = RuntimeError("render failed")
    else:
        context.close.side_effect = RuntimeError("close failed")

    with pytest.raises(RuntimeError, match=failure + " failed"):
        pdf_worker.render_pdf({"slides": []}, {})

    browser.close.assert_called_once()
    if failure != "context":
        context.close.assert_called_once()


def test_timeout_kills_and_reaps_render_process(monkeypatch):
    popen = subprocess.Popen
    processes = []

    def launch(*args, **kwargs):
        process = popen([sys.executable, "-c", "import time; time.sleep(60)"], **kwargs)
        communicate = process.communicate
        process.communicate = lambda timeout=None: communicate(
            timeout=0.1 if timeout is not None else None
        )
        processes.append(process)
        return process

    monkeypatch.setattr(pdf_worker.subprocess, "Popen", launch)
    with pytest.raises(ValueError, match="EXPORT_TIMEOUT"):
        pdf_worker.render_bounded(empty_document(), {})
    assert processes[0].returncode == -pdf_worker.signal.SIGKILL
    assert processes[0].stdout.closed and processes[0].stderr.closed


@pytest.mark.parametrize(
    "failure", [KeyboardInterrupt(), subprocess.TimeoutExpired("render", 90)]
)
def test_interrupted_render_reaps_child_even_if_group_already_exited(
    monkeypatch, failure
):
    process = Mock(pid=123)
    process.communicate.side_effect = [failure, (b"", b"")]
    monkeypatch.setattr(pdf_worker.subprocess, "Popen", Mock(return_value=process))
    monkeypatch.setattr(pdf_worker.os, "killpg", Mock(side_effect=ProcessLookupError))

    expected = (
        KeyboardInterrupt if isinstance(failure, KeyboardInterrupt) else ValueError
    )
    with pytest.raises(expected):
        pdf_worker.render_bounded(empty_document(), {})
    assert process.communicate.call_count == 2


def test_successful_render_cleans_up_remaining_process_group(monkeypatch):
    process = Mock(pid=123, returncode=0)
    process.communicate.return_value = (b"", b"")

    def launch(args, **kwargs):
        Path(args[-1]).write_bytes(b"%PDF-test")
        return process

    killpg = Mock()
    monkeypatch.setattr(pdf_worker.subprocess, "Popen", launch)
    monkeypatch.setattr(pdf_worker.os, "killpg", killpg)
    assert pdf_worker.render_bounded(empty_document(), {}) == b"%PDF-test"
    killpg.assert_called_once_with(123, pdf_worker.signal.SIGKILL)
