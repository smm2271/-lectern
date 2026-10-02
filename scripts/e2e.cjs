const { chromium } = require("@playwright/test");
const fs = require("node:fs");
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
  const errors = [];
  for (const p of [h, a, sdk]) p.on("pageerror", (e) => errors.push(e.message));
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
  await h.getByRole("button", { name: "自由瀏覽", exact: true }).click();
  await a.getByRole("button", { name: "下一步 →", exact: true }).click();
  await a.locator(".slide footer").filter({ hasText: "步驟 2" }).waitFor();
  await h.getByRole("button", { name: "強制跟隨", exact: true }).click();
  await a.locator(".slide footer").filter({ hasText: "步驟 1" }).waitFor();
  await h.getByRole("button", { name: "開始", exact: true }).click();
  await h.getByRole("button", { name: "強制", exact: true }).click();
  await a.locator(".forced-tool .clock").waitFor();
  await h.getByRole("button", { name: "關閉", exact: true }).click();
  await a.locator(".slide").waitFor();
  await h.getByRole("button", { name: "建立題目", exact: true }).click();
  await h.getByRole("button", { name: "開始作答", exact: true }).click();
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
        ],
        sessionId,
        consoleErrors: errors,
      },
      null,
      2,
    ),
  );
  console.log("E2E passed: 6 scenarios, no browser errors");
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
