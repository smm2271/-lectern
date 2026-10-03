import io
import json
import stat
import zipfile
import pytest
from app.bundles import inspect_bundle, serve_file
from app.domain import DomainError


def archive(files):
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as z:
        for name, value in files.items():
            z.writestr(name, value)
    result = output.getvalue()
    # ZipInfo normalizes Windows separators while writing; exercise raw archive names.
    for name in files:
        if "\\" in name:
            result = result.replace(name.replace("\\", "/").encode(), name.encode())
    return result


def fixture_bundle(sdk=False):
    return archive(
        {
            "release/index.html": '<html><head><link rel="stylesheet" href="/assets/main.css"></head><body><script type="module" src="/assets/main.js"></script></body></html>',
            "release/assets/main.js": 'import "./chunk.js"; const pattern = (/^hello/); const image="/assets/pic.svg";',
            "release/assets/chunk.js": "window.loaded=true;",
            "release/assets/main.css": "body{background:url(/assets/pic.svg)}",
            "release/assets/pic.svg": '<svg xmlns="http://www.w3.org/2000/svg"/>',
            "release/lectern.json": json.dumps(
                {
                    "protocolVersion": 1,
                    "slideCount": 3,
                    "canvas": {"width": 1600, "height": 900},
                }
            ),
        }
    )


def test_nested_entry_and_scoped_resources():
    data = fixture_bundle()
    meta = inspect_bundle(data)
    assert meta["entry"] == "release/index.html"
    assert meta["canvas"] == {"width": 1600, "height": 900}
    html, mime = serve_file(data, meta["entry"], "/runtime/", meta["root"])
    assert mime == "text/html"
    assert b'src="/runtime/release/assets/main.js"' in html
    assert b'<base href="/runtime/release/">' in html
    js, _ = serve_file(data, "release/assets/main.js", "/runtime/", meta["root"])
    assert b'"/runtime/release/assets/pic.svg"' in js
    assert b"(/^hello/)" in js  # Do not corrupt regular-expression literals.
    assert b'import "./chunk.js"' in js


def test_unquoted_html_resource_attributes_are_scoped():
    data = archive(
        {
            "index.html": "<script type=module src=/assets/main.js></script><link rel=stylesheet href=/assets/main.css>",
            "assets/main.js": "window.loaded=true",
            "assets/main.css": "body{}",
        }
    )
    html, _ = serve_file(data, "index.html", "/scoped/")
    assert b"src=/scoped/assets/main.js" in html
    assert b"href=/scoped/assets/main.css" in html


@pytest.mark.parametrize(
    "name",
    [
        "../index.html",
        "/index.html",
        "a/../../index.html",
        "a\\index.html",
        "C:/index.html",
        "a/./index.html",
    ],
)
def test_unsafe_paths_rejected(name):
    with pytest.raises(DomainError):
        inspect_bundle(archive({name: "hello"}))


def test_symlink_and_duplicate_and_ambiguous_rejected():
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as z:
        item = zipfile.ZipInfo("index.html")
        item.external_attr = (stat.S_IFLNK | 0o777) << 16
        z.writestr(item, "target")
    with pytest.raises(DomainError):
        inspect_bundle(output.getvalue())
    with pytest.raises(DomainError):
        inspect_bundle(archive({"one/index.html": "a", "two/index.html": "b"}))
    with pytest.raises(DomainError):
        inspect_bundle(b"not a zip")


def test_generic_keyboard_metadata():
    meta = inspect_bundle(archive({"any-name/index.html": "<h1>deck</h1>"}))
    assert not meta["slideCountKnown"]
    assert meta["slides"] == [{"id": "web", "revealSteps": 1000}]


def test_bundle_lifecycle_and_capabilities(host):
    response = host.post(
        "/api/v1/presentation-bundles?title=Static",
        content=fixture_bundle(),
        headers={"content-type": "application/zip"},
    )
    assert response.status_code == 201, response.text
    pid = response.json()["id"]
    record = host.get(f"/api/v1/presentations/{pid}").json()
    assert record["document"]["runtime"]["type"] == "bundle"
    before = host.get("/api/v1/sessions").json()
    preview = host.post(
        f"/api/v1/presentations/{pid}/preview", json={"document": record["document"]}
    )
    assert preview.status_code == 200, preview.text
    url = preview.json()["runtime"]["url"]
    host.cookies.clear()
    html = host.get(url)
    assert html.status_code == 200
    assert "sandbox allow-scripts" in html.headers["content-security-policy"]
    assert html.headers["access-control-allow-origin"] == "*"
    assert (
        host.get(
            url.replace("/release/index.html", "/release/assets/chunk.js")
        ).status_code
        == 200
    )
    assert (
        host.get(url.replace("/release/index.html", "/missing.js")).status_code == 404
    )
    assert host.get(url.replace(url.split("/")[6], "0", 1)).status_code == 403
    login = host.post(
        "/api/v1/auth/login",
        json={"username": "teacher", "password": "long-test-password"},
    )
    host.headers["x-csrf-token"] = login.json()["csrf"]
    assert host.get("/api/v1/sessions").json() == before
    session = host.post(
        "/api/v1/sessions", json={"title": "Bundle class", "presentationId": pid}
    )
    assert session.status_code == 201, session.text
    native = host.get(f"/api/v1/sessions/{session.json()['id']}/native").json()
    assert native["runtime"]["url"]
    assert (
        host.post(f"/api/v1/presentations/{pid}/exports", json={"number": 1}).json()[
            "code"
        ]
        == "BUNDLE_PDF_UNSUPPORTED"
    )
    package = host.post(f"/api/v1/presentations/{pid}/package", json={}).json()
    copy = host.post("/api/v1/presentations", json=package)
    assert copy.status_code == 201, copy.text
    assert (
        host.post(
            f"/api/v1/presentations/{copy.json()['id']}/preview", json={}
        ).status_code
        == 200
    )


def test_bundle_auth_and_config_validation(client, host):
    # The client and host fixture share a client; remove CSRF to assert mutation protection.
    token = host.headers.pop("x-csrf-token")
    assert (
        host.post("/api/v1/presentation-bundles", content=fixture_bundle()).status_code
        == 403
    )
    host.headers["x-csrf-token"] = token
    invalid = archive({"index.html": "test", "lectern.json": '{"protocolVersion":2}'})
    assert (
        host.post("/api/v1/presentation-bundles", content=invalid).json()["code"]
        == "UNSUPPORTED_BUNDLE_PROTOCOL"
    )
    assert host.get("/api/v1/presentations").json() == []
