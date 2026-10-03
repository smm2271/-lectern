const { chromium, expect } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const base = process.env.E2E_URL || "http://127.0.0.1:5173";
(async () => {
  execFileSync(
    process.env.E2E_PYTHON || "python",
    [
      "-c",
      "import os; from argon2 import PasswordHasher; from app.db import Session; from app.models import User;\nwith Session.begin() as db: db.add(User(username='recipient',password_hash=PasswordHasher().hash(os.environ['E2E_PASSWORD'])))",
    ],
    { cwd: path.resolve("apps/api"), env: process.env },
  );
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
  });
  const owner = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const guest = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const editor = await owner.newPage(),
    reader = await guest.newPage();
  const errors = [];
  for (const p of [editor, reader])
    p.on("pageerror", (e) => errors.push(e.message));
  try {
    const login = await owner.request.post(base + "/api/v1/auth/login", {
      data: { username: "teacher", password: process.env.E2E_PASSWORD },
    });
    const csrf = (await login.json()).csrf;
    const roomCountBefore = (
      await (await owner.request.get(base + "/api/v1/sessions")).json()
    ).length;
    const post = async (route, data) => {
      const r = await owner.request.post(base + "/api/v1" + route, {
        headers: { "x-csrf-token": csrf },
        data,
      });
      assert(r.ok(), await r.text());
      return r.json();
    };
    const doc = {
      schemaVersion: 1,
      canvas: { width: 1920, height: 1080 },
      globalCss:
        "h1{font-size:90px;margin:120px}img{width:120px;margin-left:120px}",
      globalJs: "",
      theme: { name: "Test", css: "", js: "", layouts: [] },
      pdfPolicy: "final",
      slides: [
        {
          id: "one",
          title: "One",
          html: "<h1>Saved shared slide</h1>",
          css: "",
          js: "",
          revealSteps: 0,
          reveal: [],
        },
        {
          id: "two",
          title: "Two",
          html: "<h1>Second shared slide</h1>",
          css: "",
          js: "",
          revealSteps: 0,
          reveal: [],
        },
      ],
    };
    const deck = await post("/presentations", {
      title: "Share browser test",
      document: doc,
    });
    const asset = await post("/assets", {
      presentationId: deck.id,
      name: "image.svg",
      mime: "image/svg+xml",
      base64: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle cx="50" cy="50" r="40" fill="blue"/></svg>',
      ).toString("base64"),
    });
    doc.slides[0].html += `<img src="asset://${asset.id}">`;
    await post(`/presentations/${deck.id}/save`, {
      baseRevision: 1,
      document: doc,
    });
    await editor.goto(`${base}/presentations/${deck.id}`);
    await editor
      .getByLabel("HTML 原始碼")
      .fill("<h1>Unsaved must stay private</h1>");
    await editor.getByRole("button", { name: "分享簡報", exact: true }).click();
    await editor
      .getByRole("button", { name: "建立分享連結", exact: true })
      .click();
    const address = editor.locator(".share-link input").first();
    await expect(address).toBeVisible();
    const url = await address.inputValue();
    await editor.getByRole("button", { name: "複製連結", exact: true }).click();
    await expect(editor.getByRole("status")).toHaveText("連結已複製。");
    await reader.goto(url);
    const frame = reader.frameLocator('iframe[title="原生投影片"]');
    await frame.getByText("Saved shared slide", { exact: true }).waitFor();
    assert.equal(
      await frame
        .getByText("Unsaved must stay private", { exact: true })
        .count(),
      0,
    );
    await expect
      .poll(() => frame.locator("img").evaluate((img) => img.naturalWidth))
      .toBeGreaterThan(0);
    assert(
      await reader.evaluate(
        () => document.documentElement.scrollHeight <= innerHeight + 1,
      ),
    );
    await reader
      .getByRole("button", { name: "下一頁或步驟", exact: true })
      .click();
    await frame.getByText("Second shared slide", { exact: true }).waitFor();
    await reader.mouse.move(20, 20);
    await reader
      .getByRole("button", { name: "登入後複製簡報", exact: true })
      .click();
    await reader.getByLabel("帳號", { exact: true }).fill("recipient");
    await reader
      .getByLabel("密碼", { exact: true })
      .fill(process.env.E2E_PASSWORD);
    await reader.getByRole("button", { name: "登入", exact: true }).click();
    await reader.waitForURL(url);
    await reader
      .getByRole("button", { name: "複製到我的簡報庫", exact: true })
      .click();
    await reader.waitForURL("**/presentations/*");
    const copyId = new URL(reader.url()).pathname.split("/")[2];
    assert.notEqual(copyId, deck.id);
    await expect(reader.getByLabel("HTML 原始碼")).toHaveValue(
      /Saved shared slide/,
    );
    await reader
      .getByLabel("HTML 原始碼")
      .fill("<h1>Recipient independent edit</h1>");
    await reader.getByRole("button", { name: "儲存修訂", exact: true }).click();
    await reader.getByText("修訂 2", { exact: true }).waitFor();
    const original = await (
      await owner.request.get(`${base}/api/v1/presentations/${deck.id}`)
    ).json();
    assert(original.document.slides[0].html.includes("Saved shared slide"));
    await editor.getByRole("button", { name: "撤銷連結", exact: true }).click();
    const anon = await browser.newContext(),
      denied = await anon.newPage();
    await denied.goto(url);
    await denied
      .getByText("分享連結不存在、已撤銷或已到期。", { exact: true })
      .waitFor();
    assert.equal(
      (
        await guest.request.get(`${base}/api/v1/presentations/${copyId}`)
      ).status(),
      200,
    );
    const zip = execFileSync(process.env.E2E_PYTHON || "python", [
      "-c",
      "import io,sys,zipfile; b=io.BytesIO(); z=zipfile.ZipFile(b,'w'); z.writestr('index.html','<h1 id=label>Shared bundle</h1><script type=module src=/assets/main.js></script>'); z.writestr('assets/main.js',\"import './chunk.js'; window.addEventListener('keydown',e=>{if(e.key==='ArrowRight')document.querySelector('#label').textContent='Bundle next step'})\"); z.writestr('assets/chunk.js','window.chunkLoaded=true'); z.close(); sys.stdout.buffer.write(b.getvalue())",
    ]);
    const bundled = await owner.request.post(
      `${base}/api/v1/presentation-bundles?title=SharedBundle`,
      {
        headers: { "x-csrf-token": csrf, "content-type": "application/zip" },
        data: zip,
      },
    );
    assert(bundled.ok(), await bundled.text());
    const bundleId = (await bundled.json()).id;
    const bundleLink = await post(`/presentations/${bundleId}/shares`, {
      allowCopy: true,
    });
    await denied.goto(base + bundleLink.path);
    const web = denied.frameLocator('iframe[title="Web 簡報"]');
    await web.getByText("Shared bundle", { exact: true }).waitFor();
    await expect
      .poll(() => web.locator("body").evaluate(() => window.chunkLoaded))
      .toBe(true);
    await denied
      .getByRole("button", { name: "下一頁或步驟", exact: true })
      .click();
    await web.getByText("Bundle next step", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    const rooms = await (
      await owner.request.get(base + "/api/v1/sessions")
    ).json();
    assert.equal(rooms.length, roomCountBefore);
    fs.mkdirSync("artifacts", { recursive: true });
    await denied.screenshot({ path: "artifacts/shared-bundle.png" });
    fs.writeFileSync(
      "artifacts/sharing-result.json",
      JSON.stringify(
        {
          publicViewer: true,
          pinnedRevision: true,
          independentTeacherCopy: true,
          revocation: true,
          bundle: true,
          noClassroom: true,
          errors,
        },
        null,
        2,
      ),
    );
    console.log(
      "Sharing E2E passed: anonymous viewer, pinned version, assets, navigation, login return, other-teacher copy, revocation and ZIP modules.",
    );
  } catch (e) {
    await editor
      .screenshot({ path: "artifacts/sharing-failure-owner.png" })
      .catch(() => {});
    await reader
      .screenshot({ path: "artifacts/sharing-failure-reader.png" })
      .catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
