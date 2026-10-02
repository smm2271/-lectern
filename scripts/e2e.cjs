const { chromium } = require("@playwright/test");
const fs = require("node:fs");
const assert = require("node:assert/strict");
(async () => {
  if (!process.env.E2E_PASSWORD)
    throw Error("Set E2E_PASSWORD for a seeded local author");
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: process.env.CHROMIUM_PATH
      ? ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"]
      : [],
  });
  const hostContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  const audienceContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const h = await hostContext.newPage(),
    a = await audienceContext.newPage();
  const base = process.env.E2E_URL || "http://127.0.0.1:5173";
  const sdk = await hostContext.newPage();
  const display = await hostContext.newPage();
  const errors = [];
  for (const p of [h, a, sdk, display])
    p.on("pageerror", (e) => errors.push(e.message));
  try {
    await h.goto(base);
    await h.getByLabel("帳號", { exact: true }).fill("teacher");
    await h.getByLabel("密碼", { exact: true }).fill(process.env.E2E_PASSWORD);
    await h.getByRole("button", { name: "登入", exact: true }).click();
    await h.waitForURL("**/sessions");
    await h.getByLabel("課堂名稱").fill("跨裝置示範課堂");
    await h.getByRole("button", { name: "建立並開始" }).click();
    await h.waitForURL("**/host");
    await h.getByText("● 已連線", { exact: true }).waitFor();
    const sessionId = new URL(h.url()).pathname.split("/")[2];
    const code = await h.locator(".join-code").innerText();
    await a.goto(base + "/join/" + code);
    await a.getByRole("button", { name: "跟隨講師", exact: true }).click();
    await a.waitForURL("**/audience?mode=follow");
    await a
      .getByText("● 已連線", { exact: true })
      .waitFor({ state: "attached" });
    await sdk.goto(base + "/examples/react-deck?sessionId=" + sessionId);
    await sdk.getByText("已接入課堂", { exact: true }).waitFor();
    await sdk.keyboard.press("PageDown");
    await a.locator(".slide footer").filter({ hasText: "步驟 1" }).waitFor();
    await h.locator(".slide footer").filter({ hasText: "步驟 1" }).waitFor();
    await h.getByRole("button", { name: "自由瀏覽", exact: true }).click();
    await a.getByRole("button", { name: "→", exact: true }).click();
    await a.locator(".slide footer").filter({ hasText: "步驟 2" }).waitFor();
    await h.getByRole("button", { name: "強制跟隨", exact: true }).click();
    await a.locator(".slide footer").filter({ hasText: "步驟 1" }).waitFor();
    await h.getByRole("button", { name: "開始", exact: true }).click();
    // Absolute commands require the version confirmed by the prior operation.
    await h.getByText("計時中", { exact: true }).waitFor();
    await h
      .locator("section.card")
      .filter({
        has: h.getByRole("heading", { name: "同步計時器", exact: true }),
      })
      .getByRole("button", { name: "強制", exact: true })
      .click();
    await a.locator(".stage-fullscreen-layer .clock").waitFor();
    await h
      .locator("section.card")
      .filter({
        has: h.getByRole("heading", { name: "同步計時器", exact: true }),
      })
      .getByRole("button", { name: "關閉", exact: true })
      .click();
    await a.locator(".slide").waitFor();
    await h.getByRole("button", { name: "建立題目", exact: true }).click();
    await h.getByRole("button", { name: "開始作答", exact: true }).click();
    await h.getByRole("button", { name: "結束作答", exact: true }).waitFor();
    await h.getByRole("button", { name: "強制檢視", exact: true }).click();
    await a.locator(".stage-fullscreen-layer .poll").waitFor();
    await a.getByRole("button", { name: "B 有點理解" }).click();
    await a.getByText("共 1 人作答", { exact: true }).waitFor();
    await h.evaluate(() => document.fonts.ready);
    await a.evaluate(() => document.fonts.ready);
    fs.mkdirSync("artifacts", { recursive: true });
    await h.screenshot({ path: "artifacts/host.png", fullPage: true });
    await a.screenshot({ path: "artifacts/audience.png", fullPage: true });
    await h.getByRole("button", { name: "關閉檢視", exact: true }).click();
    await a.locator(".slide").waitFor();
    await a.reload();
    await a.locator(".slide footer").filter({ hasText: "步驟 1" }).waitFor();
    // Compare logical geometry, text line breaks and containment across modes/sizes.
    await display.goto(base + "/sessions/" + sessionId + "/display");
    await display
      .locator(".slide footer")
      .filter({ hasText: "步驟 1" })
      .waitFor();
    const sizes = [
      { width: 1920, height: 1080 },
      { width: 1366, height: 1024 },
      { width: 393, height: 852 },
      { width: 2560, height: 1440 },
      { width: 1440, height: 1000 },
      { width: 1024, height: 768 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
      { width: 844, height: 390 },
    ];
    const geometry = async (page) => {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForFunction(() => {
        const canvas = document.querySelector(".slide-canvas");
        const viewport = document.querySelector(".slide-viewport");
        if (!canvas || !viewport) return false;
        const c = canvas.getBoundingClientRect(),
          v = viewport.getBoundingClientRect();
        const expected = Math.min(
          viewport.clientWidth / 1920,
          viewport.clientHeight / 1080,
        );
        return (
          c.width > 0 &&
          Math.abs(c.width - expected * 1920) < 0.1 &&
          c.left >= v.left - 1 &&
          c.right <= v.right + 1 &&
          c.top >= v.top - 1 &&
          c.bottom <= v.bottom + 1
        );
      });
      return page.locator(".slide").evaluate((slide) => {
        const s = slide.getBoundingClientRect(),
          scale = s.width / 1920;
        const rect = (r) => [
          (r.x - s.x) / scale,
          (r.y - s.y) / scale,
          r.width / scale,
          r.height / scale,
        ];
        const elements = [...slide.querySelectorAll("h1, p, footer, .callout")];
        return {
          size: [slide.clientWidth, slide.clientHeight],
          bounds: elements.map((e) => rect(e.getBoundingClientRect())),
          lines: elements.map((e) => {
            const range = document.createRange();
            range.selectNodeContents(e);
            return [...range.getClientRects()].map(rect);
          }),
          accessibleName: slide.getAttribute("aria-label"),
        };
      });
    };
    const closeGeometry = (actual, expected) => {
      assert.deepEqual(actual.size, [1920, 1080]);
      assert.deepEqual(actual.accessibleName, expected.accessibleName);
      for (const key of ["bounds", "lines"]) {
        const compare = (a, b) => {
          assert.equal(
            a.length,
            b.length,
            "text reflow / element count changed",
          );
          a.forEach((value, i) =>
            Array.isArray(value)
              ? compare(value, b[i])
              : assert.ok(
                  Math.abs(value - b[i]) < 1,
                  `layout changed: ${value} / ${b[i]}`,
                ),
          );
        };
        compare(actual[key], expected[key]);
      }
      for (const [x, y, w, height] of actual.bounds) {
        assert.ok(
          x >= 0 && y >= 0 && x + w <= 1921 && y + height <= 1081,
          "slide content clipped",
        );
      }
    };
    const layoutChecks = [];
    for (let step = 0; step < 5; step++) {
      const footer = await h.locator(".slide footer").innerText();
      for (const page of [a, display])
        await page
          .locator(".slide footer")
          .filter({ hasText: footer })
          .waitFor();
      const baseline = await geometry(h);
      for (const size of sizes) {
        for (const [mode, page] of [
          ["host", h],
          ["display", display],
          ["audience", a],
        ]) {
          await page.setViewportSize(size);
          closeGeometry(await geometry(page), baseline);
          layoutChecks.push({ mode, ...size, footer });
        }
      }
      if (step < 4) {
        await h.getByRole("button", { name: "下一步 →", exact: true }).click();
        await h.waitForFunction(
          (previous) =>
            document.querySelector(".slide footer").textContent !== previous,
          footer,
        );
      }
    }
    await sdk.getByText("目前頁面：summary", { exact: true }).waitFor();
    const sdkBaseline = await geometry(sdk);
    for (const size of sizes) {
      await sdk.setViewportSize(size);
      closeGeometry(await geometry(sdk), sdkBaseline);
    }
    await h.setViewportSize({ width: 1440, height: 1000 });
    await a.setViewportSize({ width: 390, height: 844 });
    await display.setViewportSize({ width: 1024, height: 768 });
    await geometry(h);
    await geometry(a);
    await geometry(display);
    await h.screenshot({ path: "artifacts/host-layout.png", fullPage: true });
    await a.screenshot({
      path: "artifacts/audience-layout.png",
      fullPage: true,
    });
    await display.screenshot({ path: "artifacts/display-layout.png" });
    // Author a native deck, then exercise the same isolated engine in all modes.
    await h.goto(base + "/presentations");
    h.once("dialog", (d) => d.accept("原生編輯驗證"));
    await h.getByRole("button", { name: "新增簡報", exact: true }).click();
    await h.waitForURL("**/presentations/*");
    await h
      .getByLabel("HTML 原始碼")
      .fill(
        '<h1 id="title">固定畫布測試</h1><p class="reveal">逐步顯示</p><button id="next">下一步</button>',
      );
    await h.getByRole("button", { name: "CSS", exact: true }).click();
    await h
      .getByLabel("CSS 原始碼")
      .fill(
        "h1{font-size:88px;margin:120px;width:1000px}p{font-size:48px}.reveal{margin-left:120px}",
      );
    await h.getByRole("button", { name: "JS", exact: true }).click();
    await h
      .getByLabel("JS 原始碼")
      .fill(
        "window.mounts=(window.mounts||0)+1;document.querySelector('#next').onclick=()=>presentation.next();",
      );
    await h.getByLabel("逐步顯示數").fill("1");
    await h
      .getByLabel("Reveal 群組", { exact: true })
      .fill('[{"selector":".reveal","enter":1}]');
    await h.getByLabel("修訂說明").fill("瀏覽器驗證");
    await h.getByRole("button", { name: "儲存修訂", exact: true }).click();
    await h.getByText("修訂 2", { exact: true }).waitFor();
    const previewEvent = h.waitForEvent("popup");
    await h
      .getByRole("button", { name: "開啟預覽視窗 ↗", exact: true })
      .click();
    const livePreview = await previewEvent;
    await livePreview
      .frameLocator('iframe[title="原生投影片"]')
      .getByText("固定畫布測試", { exact: true })
      .waitFor();
    await livePreview.close();
    await h.getByRole("button", { name: "產生 PDF", exact: true }).click();
    await h.getByRole("link", { name: "下載 PDF", exact: true }).waitFor();
    const pdfResponse = await hostContext.request.get(
      base +
        (await h
          .getByRole("link", { name: "下載 PDF", exact: true })
          .getAttribute("href")),
    );
    assert.equal(pdfResponse.status(), 200);
    assert.equal((await pdfResponse.body()).subarray(0, 4).toString(), "%PDF");
    await h
      .getByRole("button", { name: "用已儲存版本開課", exact: true })
      .click();
    await h.waitForURL("**/host");
    const nativeId = new URL(h.url()).pathname.split("/")[2];
    await h.getByText("● 已連線", { exact: true }).waitFor();
    const nativeCode = await h.locator(".join-code").innerText();
    await a.goto(base + "/join/" + nativeCode);
    await a.getByRole("button", { name: "跟隨講師", exact: true }).click();
    await a.waitForURL("**/audience?mode=follow");
    await display.goto(base + "/sessions/" + nativeId + "/display");
    for (const page of [h, a, display])
      await page
        .frameLocator('iframe[title="原生投影片"]')
        .getByText("固定畫布測試", { exact: true })
        .waitFor();
    const nativeGeometry = async (page) =>
      page
        .frameLocator('iframe[title="原生投影片"]')
        .locator("body")
        .evaluate(async (body) => {
          await document.fonts.ready;
          const title = body.querySelector("h1");
          const r = title.getBoundingClientRect();
          return {
            width: innerWidth,
            height: innerHeight,
            title: { x: r.x, y: r.y, width: r.width, height: r.height },
            mode: presentation.mode,
            mounts: window.mounts,
            origin: location.origin,
          };
        });
    const nativeBaseline = await nativeGeometry(h);
    assert.equal(
      await h
        .frameLocator('iframe[title="原生投影片"]')
        .locator("body")
        .evaluate(() =>
          document.fonts.check('88px "Noto Sans TC"', "固定畫布測試"),
        ),
      true,
      "Native Chinese font must load in the opaque sandbox",
    );
    assert.equal(nativeBaseline.width, 1920);
    assert.equal(nativeBaseline.height, 1080);
    for (const page of [h, a, display])
      for (const size of sizes) {
        await page.setViewportSize(size);
        const value = await nativeGeometry(page);
        assert.deepEqual(value.title, nativeBaseline.title);
        assert.equal(value.width, 1920);
        assert.equal(value.height, 1080);
      }
    assert.equal((await nativeGeometry(a)).mode, "audience");
    assert.equal((await nativeGeometry(display)).mode, "display");
    // Restore the desktop interaction viewport after the geometry matrix.
    for (const page of [h, a, display])
      await page.setViewportSize({ width: 1440, height: 1000 });
    await h.evaluate(() => window.scrollTo(0, 0));
    await h.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    const nativeNext = h
      .frameLocator('iframe[title="原生投影片"]')
      .getByRole("button", { name: "下一步", exact: true });
    await nativeNext.evaluate((el) =>
      el.addEventListener("click", () => (el.dataset.clicked = "true")),
    );
    // Map logical iframe coordinates to the transformed canvas explicitly.
    const canvasBox = await h.locator(".slide-canvas").boundingBox();
    const target = await nativeNext.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    await h.mouse.click(
      canvasBox.x + (target.x * canvasBox.width) / 1920,
      canvasBox.y + (target.y * canvasBox.height) / 1080,
    );
    assert.equal(
      await nativeNext.getAttribute("data-clicked"),
      "true",
      "Native SDK button must receive the physical click",
    );
    await a
      .frameLocator('iframe[title="原生投影片"]')
      .getByText("逐步顯示", { exact: true })
      .waitFor({ state: "visible" });
    assert.equal((await nativeGeometry(h)).mounts, 1);
    // Opaque sandbox blocks source access to Host credentials and DOM.
    const sandboxed = await h
      .frameLocator('iframe[title="原生投影片"]')
      .locator("body")
      .evaluate(() => {
        try {
          return parent.document.cookie;
        } catch {
          return "blocked";
        }
      });
    assert.equal(sandboxed, "blocked");
    await h.getByRole("button", { name: "新增空白白板", exact: true }).click();
    await h.locator(".drawing-canvas svg").waitFor();
    await h.getByRole("button", { name: "開啟聊天", exact: true }).click();
    await h.getByLabel("訊息", { exact: true }).fill("原生課堂聊天");
    await h.getByRole("button", { name: "傳送訊息", exact: true }).click();
    await h.getByText("原生課堂聊天", { exact: true }).waitFor();
    await h.reload();
    await h.getByText("原生課堂聊天", { exact: true }).waitFor();
    await h.locator(".drawing-canvas svg").waitFor();
    await h.setViewportSize({ width: 1440, height: 1000 });
    await h.screenshot({ path: "artifacts/native-host.png", fullPage: true });
    await a.setViewportSize({ width: 393, height: 852 });
    await a.screenshot({
      path: "artifacts/native-audience.png",
      fullPage: true,
    });
    await h.getByRole("button", { name: "強制聊天檢視", exact: true }).click();
    await a
      .locator(".stage-fullscreen-layer")
      .getByLabel("訊息", { exact: true })
      .fill("学生端訊息");
    await a
      .locator(".stage-fullscreen-layer")
      .getByRole("button", { name: "傳送訊息", exact: true })
      .click();
    await h.getByText("学生端訊息", { exact: true }).waitFor();
    await h.getByRole("button", { name: "關閉聊天檢視", exact: true }).click();
    const boardSvg = h.locator(".drawing-canvas svg");
    await boardSvg.scrollIntoViewIfNeeded();
    const box = await boardSvg.boundingBox();
    await h.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
    await h.mouse.down();
    await h.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.8, {
      steps: 10,
    });
    await h.mouse.up();
    await h
      .locator('.drawing-canvas svg polyline[points]:not([points=""])')
      .first()
      .waitFor();
    await h.getByText("新增其他題型／Quiz（測驗）", { exact: true }).click();
    const builder = h.locator("details").filter({
      has: h.getByText("新增其他題型／Quiz（測驗）", { exact: true }),
    });
    await builder
      .getByLabel("題型", { exact: true })
      .selectOption("word_cloud");
    await builder.getByLabel("題目", { exact: true }).fill("文字雲驗證");
    await builder
      .getByRole("button", { name: "建立待開始題目", exact: true })
      .click();
    const poll = h.locator(".poll").filter({
      has: h.getByRole("heading", { name: "文字雲驗證", exact: true }),
    });
    await poll.getByRole("button", { name: "開始作答", exact: true }).click();
    await poll.getByRole("button", { name: "結束作答", exact: true }).waitFor();
    await poll
      .locator("..")
      .getByRole("button", { name: "強制檢視", exact: true })
      .click();
    await a
      .locator(".stage-fullscreen-layer")
      .getByLabel("你的回答", { exact: true })
      .fill("Lectern");
    await a
      .locator(".stage-fullscreen-layer")
      .getByRole("button", { name: "送出回答", exact: true })
      .click();
    await poll.getByText("共 1 人作答", { exact: true }).waitFor();
    await h.goto(base + "/sessions");
    await h.getByLabel("課堂名稱").fill("歷史載入驗證");
    await h.getByRole("button", { name: "建立並開始", exact: true }).click();
    await h.waitForURL("**/host");
    await h.getByText("● 已連線", { exact: true }).waitFor();
    await h.getByText("載入歷史課堂", { exact: true }).click();
    await h.getByLabel("來源", { exact: true }).selectOption(nativeId);
    await h.getByRole("button", { name: "預覽載入", exact: true }).click();
    await h
      .getByRole("button", { name: "確認載入所選內容", exact: true })
      .click();
    await h
      .locator(".poll")
      .filter({
        has: h.getByRole("heading", { name: "文字雲驗證", exact: true }),
      })
      .getByText("共 0 人作答", { exact: true })
      .waitFor();
    if (errors.length) throw Error(errors.join("\n"));
    fs.writeFileSync(
      "artifacts/e2e-result.json",
      JSON.stringify(
        {
          passed: true,
          scenarios: [
            "登入／建立／QR 加入",
            "React Adapter 鍵盤、教師與學生同步",
            "FREE 本機瀏覽／LOCKED 拉回",
            "FORCE 計時器／恢復簡報",
            "投票送出及結果同步",
            "學生重新載入恢復",
            "三模式、九種尺寸固定畫布與文字換行一致",
            "React SDK 示例九種尺寸排版一致",
            "原生作者儲存／三模式固定幾何／隔離／JS 導覽",
            "白板筆跡／聊天保存、學生傳送及重新載入",
            "文字雲 UI 作答／歷史載入不複製答案",
            "PDF 工作佇列與授權下載",
          ],
          sessionId,
          consoleErrors: errors,
          layoutChecks,
        },
        null,
        2,
      ),
    );
    console.log("E2E passed: 12 scenarios, no browser errors");
  } catch (error) {
    fs.mkdirSync("artifacts", { recursive: true });
    for (const [name, page] of [
      ["host", h],
      ["audience", a],
      ["sdk", sdk],
      ["display", display],
    ]) {
      await page
        .screenshot({ path: `artifacts/failure-${name}.png`, fullPage: true })
        .catch(() => {});
    }
    throw error;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
