"""啟動隔離測試服務，執行真實 Chromium 端到端檢查。"""

import os, subprocess, sys, tempfile, time, secrets, urllib.request
from pathlib import Path

root = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as temp:
    env = os.environ.copy()
    env["DATABASE_URL"] = env.get(
        "E2E_DATABASE_URL", "sqlite:///" + str(Path(temp) / "e2e.db")
    )
    env["COOKIE_SECURE"] = "false"
    env["ALLOWED_ORIGINS"] = "http://127.0.0.1:5173"
    env["SEED_PASSWORD"] = secrets.token_urlsafe(24)
    env["E2E_PASSWORD"] = env["SEED_PASSWORD"]
    env["E2E_URL"] = "http://127.0.0.1:5173"
    env["NATIVE_FONT_DIR"] = str(root / "apps/web/node_modules/@fontsource/noto-sans-tc/files")
    print(
        "Browser test database:",
        "PostgreSQL"
        if env["DATABASE_URL"].startswith("postgresql")
        else "SQLite (does not validate PostgreSQL locks)",
        flush=True,
    )
    subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=root / "apps/api",
        env=env,
        check=True,
    )
    subprocess.run(
        [sys.executable, "-m", "app.seed"], cwd=root / "apps/api", env=env, check=True
    )
    processes = []
    logs = []
    try:
        for command, cwd, name in [
            ([sys.executable,"-m","app.pdf_worker"],root/"apps/api","pdf-worker"),
            (
                [
                    sys.executable,
                    "-m",
                    "uvicorn",
                    "app.main:app",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    "8000",
                    "--no-access-log",
                ],
                root / "apps/api",
                "api",
            ),
            (
                [
                    "pnpm",
                    "--filter",
                    "@lectern/web",
                    "exec",
                    "vite",
                    "--host",
                    "127.0.0.1",
                ],
                root,
                "web",
            ),
        ]:
            log = open(Path(temp) / (name + ".log"), "w+")
            logs.append(log)
            processes.append(
                subprocess.Popen(command, cwd=cwd, env=env, stdout=log, stderr=log)
            )
        for url in ["http://127.0.0.1:8000/api/v1/health", "http://127.0.0.1:5173"]:
            for _ in range(100):
                try:
                    urllib.request.urlopen(url, timeout=1)
                    break
                except Exception:
                    time.sleep(0.1)
            else:
                raise RuntimeError("Server did not start: " + url)
        subprocess.run(
            ["node", "scripts/e2e.cjs"], cwd=root, env=env, check=True, timeout=180
        )
    except Exception:
        for log in logs:
            log.flush()
            log.seek(0)
            print(log.read()[-6000:])
        raise
    finally:
        for p in processes:
            p.terminate()
        for p in processes:
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()
        for log in logs:
            log.close()
