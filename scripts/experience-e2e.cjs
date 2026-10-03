const { chromium, expect } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const base = process.env.E2E_URL || "http://127.0.0.1:5173";
function zip(files) {
  return execFileSync(process.env.E2E_PYTHON || "python", [
    "-c",
    "import io,sys,json,zipfile; b=io.BytesIO(); z=zipfile.ZipFile(b,'w',zipfile.ZIP_DEFLATED); [z.writestr(k,v) for k,v in json.loads(sys.argv[1]).items()]; z.close(); sys.stdout.buffer.write(b.getvalue())",
    JSON.stringify(files),
  ]);
}
(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
  });
  const host = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    }),
    student = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
  const editor = await host.newPage(),
    a = await student.newPage(),
    display = await host.newPage();
  const errors = [];
  for (const page of [editor, a, display])
    page.on("pageerror", (e) => errors.push(e.message));
  const login = await host.request.post(base + "/api/v1/auth/login", {
    data: { username: "teacher", password: process.env.E2E_PASSWORD },
  });
  assert.equal(login.status(), 200);
  const csrf = (await login.json()).csrf;
  const post = async (path, data) => {
    const r = await host.request.post(base + "/api/v1" + path, {
      headers: { "x-csrf-token": csrf },
      data,
    });
    assert(r.ok(), await r.text());
    return r.json();
  };
  const get = async (path) =>
    (await host.request.get(base + "/api/v1" + path)).json();
  try {
    const native = await post("/presentations", { title: "Detached workflow" });
    const record = await get("/presentations/" + native.id);
    record.document.slides[0].html = '<h1 id="heading">Initial text</h1>';
    record.document.slides[0].css =
      "h1{margin:120px;font-size:88px;width:1000px}";
    await post(`/presentations/${native.id}/save`, {
      baseRevision: 1,
      document: record.document,
    });
    const before = (await get("/sessions")).length;
    await editor.goto(base + "/presentations/" + native.id);
    const [preview] = await Promise.all([
      editor.waitForEvent("popup"),
      editor
        .getByRole("button", { name: "開啟預覽視窗 ↗", exact: true })
        .click(),
    ]);
    preview.on("pageerror", (e) => errors.push(e.message));
    const pf = preview.frameLocator('iframe[title="原生投影片"]');
    await pf.locator("#heading").waitFor();
    await editor
      .getByLabel("HTML 原始碼")
      .fill('<h1 id="heading">Unsaved live text</h1>');
    await pf.getByText("Unsaved live text", { exact: true }).waitFor();
    await editor.getByRole("button", { name: "CSS", exact: true }).click();
    await editor
      .getByLabel("CSS 原始碼")
      .fill(
        "h1{position:absolute;left:240px;top:160px;margin:0;font-size:88px;width:1000px}",
      );
    await preview.waitForFunction(() => {
      const f = document.querySelector("iframe");
      return !!f;
    });
    await expect(pf.locator("#heading")).toHaveCSS("left", "240px");
    await editor.getByRole("button", { name: "新增頁", exact: true }).click();
    await pf.getByText("新投影片", { exact: true }).waitFor();
    await editor.getByRole("button", { name: "刪除頁", exact: true }).click();
    await pf.getByText("Unsaved live text", { exact: true }).waitFor();
    const asset = await post("/assets", {
      presentationId: native.id,
      name: "blue.svg",
      mime: "image/svg+xml",
      base64: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="blue"/></svg>',
      ).toString("base64"),
    });
    await editor.getByRole("button", { name: "HTML", exact: true }).click();
    await editor
      .getByLabel("HTML 原始碼")
      .fill(
        `<h1 id="heading">Unsaved live text</h1><img id="asset" src="asset://${asset.id}" style="width:64px;height:64px">`,
      );
    await pf.locator("#asset").waitFor();
    await expect(pf.locator("#asset")).toHaveJSProperty("naturalWidth", 64);
    await editor.getByRole("button", { name: "儲存修訂", exact: true }).click();
    await preview.getByText(/修訂 3/).waitFor();
    assert.equal((await get("/sessions")).length, before);
    await preview.screenshot({ path: "artifacts/experience-preview.png" });
    await preview.close();
    console.log(
      "Verified detached preview edits, styles, slides, assets and revision without a classroom.",
    );
    const bundleFiles = {
      "release/index.html":
        '<html><head><link rel="stylesheet" href="/assets/main.css"></head><body><h1 id="bundle-title"></h1><button id="bundle-next">SDK next</button><img src="/assets/pic.svg"><script type="module" src="/assets/main.js"></script></body></html>',
      "release/assets/main.css":
        "body{margin:0;background:#143b30;color:white;font-family:Arial}h1{position:absolute;left:120px;top:160px;font-size:80px}button{position:absolute;left:120px;top:400px;font-size:32px;padding:16px 24px}img{position:absolute;left:900px;top:100px;width:100px}",
      "release/assets/pic.svg":
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle cx="50" cy="50" r="40" fill="#0071e3"/></svg>',
      "release/assets/chunk.js": 'export const title="SDK slide ";',
      "release/assets/main.js":
        'import {title} from "./chunk.js";let current={slideId:"one",revealStep:0},listener;window.LecternBundle.register({getManifest(){return {slides:[{id:"one",revealSteps:0},{id:"two",revealSteps:0}]}},readState(){return current},applyState(p){current=p;document.querySelector("#bundle-title").textContent=title+p.slideId},subscribeIntent(fn){listener=fn;document.querySelector("#bundle-next").onclick=()=>fn({type:"next"});return()=>{}},getPresenterNotes(){return "Presenter only"}});',
      "release/lectern.json": JSON.stringify({
        protocolVersion: 1,
        canvas: { width: 1600, height: 900 },
        slides: [
          { id: "one", revealSteps: 0 },
          { id: "two", revealSteps: 0 },
        ],
      }),
    };
    const upload = await host.request.post(
      base + "/api/v1/presentation-bundles?title=SDK+Bundle",
      {
        headers: { "x-csrf-token": csrf, "content-type": "application/zip" },
        data: zip(bundleFiles),
      },
    );
    assert.equal(upload.status(), 201, await upload.text());
    const bundle = await upload.json();
    const room = await post("/sessions", {
      title: "Bundle classroom",
      presentationId: bundle.id,
    });
    await editor.goto(`${base}/sessions/${room.id}/host`);
    await editor.getByText("● 已連線", { exact: true }).waitFor();
    const hf = editor.frameLocator('iframe[title="Web 簡報"]');
    await hf.getByText("SDK slide one", { exact: true }).waitFor();
    const code = await editor.locator(".join-code").innerText();
    await a.goto(base + "/join/" + code);
    await a.getByRole("button", { name: "跟隨講師", exact: true }).click();
    await a.waitForURL("**/audience?mode=follow");
    await display.goto(`${base}/sessions/${room.id}/display`);
    const af = a.frameLocator('iframe[title="Web 簡報"]'),
      df = display.frameLocator('iframe[title="Web 簡報"]');
    await af.getByText("SDK slide one", { exact: true }).waitFor();
    await df.getByText("SDK slide one", { exact: true }).waitFor();
    await hf.locator("#bundle-next").evaluate((el) => {
      const original = el.onclick;
      el.onclick = (event) => {
        el.dataset.clicked = "yes";
        original(event);
      };
    });
    await editor.getByText("講者備註：Presenter only").waitFor();
    await editor.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    const canvasBox = await editor.locator(".slide-canvas").boundingBox();
    const target = await hf.locator("#bundle-next").evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    await editor.mouse.click(
      canvasBox.x + (target.x * canvasBox.width) / 1600,
      canvasBox.y + (target.y * canvasBox.height) / 900,
    );
    await expect(hf.locator("#bundle-next")).toHaveAttribute(
      "data-clicked",
      "yes",
    );
    await expect
      .poll(async () => (await get(`/sessions/${room.id}`)).state.presentation)
      .toEqual({ slideId: "two", revealStep: 0 });
    await af.getByText("SDK slide two", { exact: true }).waitFor();
    await df.getByText("SDK slide two", { exact: true }).waitFor();
    await a.reload();
    await af.getByText("SDK slide two", { exact: true }).waitFor();
    const geometry = await hf.locator("#bundle-title").evaluate((e) => ({
      x: e.offsetLeft,
      y: e.offsetTop,
      size: getComputedStyle(e).fontSize,
    }));
    assert.deepEqual(
      await af.locator("#bundle-title").evaluate((e) => ({
        x: e.offsetLeft,
        y: e.offsetTop,
        size: getComputedStyle(e).fontSize,
      })),
      geometry,
    );
    assert.deepEqual(
      await df.locator("#bundle-title").evaluate((e) => ({
        x: e.offsetLeft,
        y: e.offsetTop,
        size: getComputedStyle(e).fontSize,
      })),
      geometry,
    );
    for (const page of [a, display])
      assert(
        await page.evaluate(
          () =>
            document.documentElement.scrollHeight <= innerHeight &&
            document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    await a.mouse.move(10, 10);
    await a.getByRole("button", { name: "Q&A", exact: true }).click();
    await a.getByRole("dialog", { name: "課堂問答" }).waitFor();
    await a.getByLabel("你的問題", { exact: true }).fill("Stage question");
    await a.getByRole("button", { name: "送出問題", exact: true }).click();
    await editor.getByText("Stage question", { exact: true }).waitFor();
    await a.getByRole("button", { name: "關閉面板" }).click();
    await a.getByRole("button", { name: "Chat", exact: true }).click();
    await a.getByRole("dialog", { name: "課堂聊天" }).waitFor();
    await a.keyboard.press("Escape");
    await a.getByRole("button", { name: "Poll", exact: true }).click();
    await a.getByRole("dialog", { name: "課堂投票" }).waitFor();
    await a.keyboard.press("Escape");
    await a.getByRole("button", { name: "⛶ 全螢幕" }).focus();
    await a.evaluate(() => document.activeElement.blur());
    await a.waitForTimeout(4200);
    assert(
      await a
        .locator(".presentation-stage")
        .evaluate((e) => e.classList.contains("controls-hidden")),
    );
    await a.mouse.move(10, 10);
    await a.locator(".controls-visible").waitFor();
    await display.mouse.move(10, 10);
    await display.getByRole("button", { name: "QR · 加入課堂" }).click();
    await display.getByRole("dialog", { name: "加入這堂課" }).waitFor();
    assert.equal(
      await df.getByText("SDK slide two", { exact: true }).count(),
      1,
    );
    await display.screenshot({ path: "artifacts/experience-display-qr.png" });
    await display
      .getByRole("button", { name: "開始簡報", exact: true })
      .click();
    await a.screenshot({ path: "artifacts/experience-student.png" });
    const generic = await host.request.post(
      base + "/api/v1/presentation-bundles?title=Generic",
      {
        headers: { "x-csrf-token": csrf, "content-type": "application/zip" },
        data: zip({
          "anything/index.html":
            '<html><body><h1 id="generic">0</h1><script>let n=0;document.addEventListener("keydown",e=>{if(e.key==="ArrowRight")n++;if(e.key==="ArrowLeft")n--;document.querySelector("#generic").textContent=n})</script></body></html>',
        }),
      },
    );
    assert.equal(generic.status(), 201);
    const genericRoom = await post("/sessions", {
      title: "Generic classroom",
      presentationId: (await generic.json()).id,
    });
    await editor.goto(`${base}/sessions/${genericRoom.id}/host`);
    await editor.getByText("● 已連線", { exact: true }).waitFor();
    await editor.getByRole("button", { name: "下一步 →", exact: true }).click();
    await hf.getByText("1", { exact: true }).waitFor();
    await editor.reload();
    await hf.getByText("1", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    fs.writeFileSync(
      "artifacts/experience-result.json",
      JSON.stringify(
        {
          passed: true,
          checks: [
            "detached edits/css/assets/add/delete/revision",
            "preview creates no classroom",
            "SDK bundle modules/css/image/restore",
            "fixed geometry across 3 modes",
            "student no scroll/drawers/auto hide",
            "display QR overlay",
            "generic keyboard restore",
          ],
        },
        null,
        2,
      ),
    );
    console.log(
      "Presentation Experience E2E passed: live preview, SDK/generic ZIP runtimes, student stage, display overlay and fixed geometry.",
    );
  } catch (e) {
    for (const [name, p] of [
      ["editor", editor],
      ["student", a],
      ["display", display],
    ])
      await p
        .screenshot({ path: `artifacts/experience-failure-${name}.png` })
        .catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
