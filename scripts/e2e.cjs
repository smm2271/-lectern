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
    await a.getByText("● 已連線", { exact: true }).waitFor();
    await sdk.goto(base + "/examples/react-deck?sessionId=" + sessionId);
    await sdk.getByText("已接入課堂", { exact: true }).waitFor();
    await sdk.keyboard.press("PageDown");
    await a.locator(".slide footer").filter({ hasText: "步驟 1" }).waitFor();
    await h.locator(".slide footer").filter({ hasText: "步驟 1" }).waitFor();
    await h.getByRole("button", { name: "自由瀏覽", exact: true }).click();
    await a.getByRole("button", { name: "下一步 →", exact: true }).click();
    await a.locator(".slide footer").filter({ hasText: "步驟 2" }).waitFor();
    await h.getByRole("button", { name: "強制跟隨", exact: true }).click();
    await a.locator(".slide footer").filter({ hasText: "步驟 1" }).waitFor();
    await h.getByRole("button", { name: "開始", exact: true }).click();
    // Absolute commands require the version confirmed by the prior operation.
    await h.getByText("計時中", { exact: true }).waitFor();
    await h.getByRole("button", { name: "強制", exact: true }).click();
    await a.locator(".forced-tool .clock").waitFor();
    await h.getByRole("button", { name: "關閉", exact: true }).click();
    await a.locator(".slide").waitFor();
    await h.getByRole("button", { name: "建立題目", exact: true }).click();
    await h.getByRole("button", { name: "開始作答", exact: true }).click();
    await h.getByRole("button", { name: "結束作答", exact: true }).waitFor();
    await h.getByRole("button", { name: "強制檢視", exact: true }).click();
    await a.locator(".forced-tool .poll").waitFor();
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
          ],
          sessionId,
          consoleErrors: errors,
          layoutChecks,
        },
        null,
        2,
      ),
    );
    console.log("E2E passed: 8 scenarios, no browser errors");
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
