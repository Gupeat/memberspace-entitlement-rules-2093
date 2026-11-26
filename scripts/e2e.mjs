import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";
import { findBrowser } from "./find-browser.mjs";
import { REPO_ROOT, sha256File } from "./acceptance-lib.mjs";

const PROTOCOL = "http";
const HOST = "127.0.0.1";
const PORT = 4173;
const BASE_URL = `${PROTOCOL}://${HOST}:${PORT}`;
const ENTRY = "/academy/settings/entitlements";
const SCREEN_DIR = path.join(REPO_ROOT, "docs", "screens");
const ARTIFACT_DIR = path.join(REPO_ROOT, "artifacts");
const TODAY = "2026-11-25";
const FIXED_TIME = new Date("2026-11-25T02:00:00.000Z");
const CONFIRM_SENTENCE = "启用后该等级原规则自动停用，已扣减的记录不受影响";
const SOURCE = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "mock", "entitlements.json"), "utf8"));

const screenshots = [];
const consoleErrors = [];
const checks = [];
let assertions = 0;

function fail(message) {
  throw new Error(`断言失败：${message}`);
}

function check(condition, message) {
  assertions += 1;
  checks.push(message);
  if (!condition) fail(message);
}

function formatDateTime(iso) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    hourCycle: "h23"
  });
  const parts = formatter.formatToParts(new Date(iso));
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

function expectedGroups() {
  const levels = [...SOURCE.levels].sort((a, b) => a.rank - b.rank);
  return levels.map((level) => {
    const rules = SOURCE.rules.filter((rule) => rule.levelId === level.id && rule.deleted_at === null);
    const active = rules.find((rule) => rule.status === "active") ?? null;
    const history = rules
      .filter((rule) => rule.status === "inactive")
      .sort((a, b) => {
        if (a.effectiveDate !== b.effectiveDate) return a.effectiveDate < b.effectiveDate ? 1 : -1;
        return a.updated_at < b.updated_at ? 1 : -1;
      });
    const categoryNames = (active?.categoryIds ?? []).map(
      (id) => SOURCE.categories.find((category) => category.id === id)?.name ?? id
    );
    const deduction = SOURCE.deductionSummary.find((item) => item.levelId === level.id) ?? null;
    return { level, active, history, categoryNames, deduction };
  });
}

const groups = expectedGroups();
const stats = {
  levels: SOURCE.levels.length,
  active: SOURCE.rules.filter((rule) => rule.status === "active" && rule.deleted_at === null).length,
  history: SOURCE.rules.filter((rule) => rule.status === "inactive" && rule.deleted_at === null).length,
  empty: groups.filter((group) => !group.active).length
};

function ensurePortFree(port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    socket.setTimeout(1200);
    socket.once("connect", () => {
      socket.destroy();
      reject(new Error(`端口 ${port} 已被占用，无法启动预览服务`));
    });
    socket.once("timeout", () => {
      socket.destroy();
      resolve();
    });
    socket.once("error", () => {
      socket.destroy();
      resolve();
    });
  });
}

async function waitForServer(url, attempts = 150) {
  for (let index = 0; index < attempts; index += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // 预览服务尚未就绪，继续等待。
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("预览服务在 30 秒内未就绪");
}

async function main() {
  fs.mkdirSync(SCREEN_DIR, { recursive: true });
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
  await ensurePortFree(4173);

  const server = spawn(
    process.execPath,
    [
      path.join(REPO_ROOT, "node_modules", "vite", "bin", "vite.js"),
      "preview",
      "--host",
      "127.0.0.1",
      "--port",
      "4173",
      "--strictPort"
    ],
    { cwd: REPO_ROOT, stdio: ["ignore", "pipe", "pipe"] }
  );
  let serverLog = "";
  server.stdout.on("data", (chunk) => {
    serverLog += chunk.toString();
  });
  server.stderr.on("data", (chunk) => {
    serverLog += chunk.toString();
  });

  let browser;
  try {
    await waitForServer(BASE_URL);
    browser = await chromium.launch({ executablePath: findBrowser(), headless: true });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1100 },
      locale: "zh-CN",
      timezoneId: "Asia/Shanghai"
    });
    const page = await context.newPage();
    await page.clock.setFixedTime(FIXED_TIME);
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => consoleErrors.push(error.message));
    const externalRequests = [];
    const isLocalUrl = (url) =>
      url.startsWith(BASE_URL) || url.startsWith(BASE_URL.replace(/^http/, "ws")) || /^(data|blob|about):/.test(url);
    page.on("request", (request) => {
      const url = request.url();
      if (!isLocalUrl(url)) externalRequests.push(url);
    });
    page.on("websocket", (socket) => {
      const url = socket.url();
      if (!isLocalUrl(url)) externalRequests.push(url);
    });

    const locator = (testId) => page.locator(`[data-testid="${testId}"]`);
    const visible = async (testId) => locator(testId).isVisible().catch(() => false);
    const readText = async (testId) => (await locator(testId).innerText()).trim();
    const readNumber = async (testId) => Number.parseInt((await readText(testId)).replace(/[^\d-]/g, ""), 10);
    const clickSave = async () => {
      await page.getByRole("button", { name: "保存并启用" }).click();
    };
    const screenshot = async (name, options = {}) => {
      const filePath = path.join(SCREEN_DIR, name);
      await page.screenshot({ path: filePath, fullPage: Boolean(options.fullPage) });
      screenshots.push({
        path: `docs/screens/${name}`,
        sha256: sha256File(filePath),
        bytes: fs.statSync(filePath).size,
        generatedAt: fs.statSync(filePath).mtimeMs
      });
    };
    const elementScreenshot = async (testId, name) => {
      const filePath = path.join(SCREEN_DIR, name);
      await locator(testId).screenshot({ path: filePath });
      screenshots.push({
        path: `docs/screens/${name}`,
        sha256: sha256File(filePath),
        bytes: fs.statSync(filePath).size,
        generatedAt: fs.statSync(filePath).mtimeMs
      });
    };
    const setCategory = async (categoryId, checked) => {
      const box = locator(`category-${categoryId}`);
      if (checked) await box.check();
      else await box.uncheck();
    };

    await page.goto(`${BASE_URL}${ENTRY}`, { waitUntil: "domcontentloaded" });
    await locator("level-groups").waitFor({ state: "visible" });

    // 默认有权限账号与菜单
    check((await locator("nav-entitlements").count()) === 1, "学院管理员应看到会籍权益菜单");
    check((await locator("nav-entitlements").innerText()).includes("会籍权益门数规则"), "菜单名称应为会籍权益门数规则");
    check((await locator("account-switcher").inputValue()) === "acc-lin", "默认演示身份应为林知夏");
    check((await readNumber("mock-create-count")) === 0, "初始 mock 写请求计数应为 0");

    // 汇总数字全部来自数据源
    check((await readNumber("stat-levels")) === stats.levels, "统计卡等级数应等于 mock 等级数");
    check((await readNumber("stat-active")) === stats.active, "统计卡启用规则数应等于 mock 派生值");
    check((await readNumber("stat-history")) === stats.history, "统计卡历史规则数应等于 mock 派生值");
    check((await readNumber("stat-empty")) === stats.empty, "统计卡待配置等级数应等于 mock 派生值");

    // 等级分组与当前规则
    check((await page.locator('[data-testid^="level-card-"]').count()) === stats.levels, "等级卡片数应等于 mock 等级数");
    for (const group of groups) {
      const code = group.level.code;
      check(await visible(`level-card-${code}`), `缺少等级卡片 ${group.level.name}`);
      check((await readText(`level-card-${code}`)).includes(group.level.name), `等级卡片应显示 ${group.level.name}`);
      if (group.active) {
        check(
          (await readText(`rule-doors-${code}`)).replace(/\s+/g, "") === `${group.active.doorsPerPeriod}门/期`,
          `${group.level.name} 门数与 mock 不符`
        );
        const tags = await page.locator(`[data-testid="level-card-${code}"] .category-tags .category-tag`).allInnerTexts();
        check(
          JSON.stringify(tags.map((item) => item.trim())) === JSON.stringify(group.categoryNames),
          `${group.level.name} 类别与 mock 不符：${JSON.stringify(tags)} vs ${JSON.stringify(group.categoryNames)}`
        );
        check(
          (await page.locator(`[data-testid="level-card-${code}"] time`).innerText()).trim() === group.active.effectiveDate,
          `${group.level.name} 生效日期与 mock 不符`
        );
        const modifier = `${group.active.updated_by} · ${formatDateTime(group.active.updated_at)}`;
        check((await readText(`rule-modifier-${code}`)) === modifier, `${group.level.name} 最近修改人与时间应为 ${modifier}`);
        if (group.deduction) {
          check(
            (await readText(`deduction-${code}`)).includes(`本期已扣减 ${group.deduction.deductedDoors} 门`),
            `${group.level.name} 扣减汇总与 mock 不符`
          );
        }
        if (group.history.length > 0) {
          check(
            (await locator(`history-toggle-${code}`).getAttribute("aria-expanded")) === "false",
            `${group.level.name} 历史默认应收起`
          );
          check(!(await visible(`history-list-${code}`)), `${group.level.name} 历史默认不应渲染`);
        } else {
          check(await visible(`no-history-${code}`), `${group.level.name} 应显示暂无历史规则`);
        }
      } else {
        check(await visible(`empty-${code}`), `${group.level.name} 应显示空状态`);
        check((await readText(`empty-${code}`)).includes("尚未配置权益规则"), `${group.level.name} 空状态文案不完整`);
      }
    }

    // AC2：门数 51 无法保存并提示范围
    await locator("rule-level").selectOption("lvl-standard");
    await locator("rule-doors").fill("51");
    await setCategory("cat-seminar", true);
    await locator("rule-effective-date").fill(TODAY);
    await clickSave();
    await locator("error-doors").waitFor({ state: "visible" });
    const doorsError = await readText("error-doors");
    check(doorsError.includes("0–50"), `51 的范围提示应包含 0–50，实际：${doorsError}`);
    check(!(await visible("confirm-text")), "51 时不应打开启用确认弹窗");
    check((await readNumber("mock-create-count")) === 0, "51 时不应产生 mock 写请求");
    await screenshot("door-51-range.png", { fullPage: true });

    // 类别至少 1 个
    await locator("rule-doors").fill("10");
    await setCategory("cat-seminar", false);
    await clickSave();
    await locator("error-categories").waitFor({ state: "visible" });
    check((await readText("error-categories")).includes("至少选择 1 个"), "空类别应提示至少选择 1 个");
    check(!(await visible("confirm-text")), "空类别不应打开确认弹窗");
    check((await readNumber("mock-create-count")) === 0, "空类别不应产生 mock 写请求");

    // 过去日期被拒绝
    await setCategory("cat-seminar", true);
    await locator("rule-effective-date").fill("2026-11-24");
    await clickSave();
    await locator("error-effective-date").waitFor({ state: "visible" });
    check((await readText("error-effective-date")).includes("不能早于今天"), "过去日期应提示不能早于今天");
    check(!(await visible("confirm-text")), "过去日期不应打开确认弹窗");
    check((await readNumber("mock-create-count")) === 0, "过去日期不应产生 mock 写请求");

    // 边界 0 与 50：可以进入确认弹窗，取消后不写
    await locator("rule-effective-date").fill(TODAY);
    await locator("rule-doors").fill("0");
    await clickSave();
    await locator("confirm-text").waitFor({ state: "visible" });
    const confirmText = await readText("confirm-text");
    check(confirmText.includes(CONFIRM_SENTENCE), `确认弹窗必须包含指定句，实际：${confirmText}`);
    await page.getByRole("button", { name: "取消" }).click();
    await page.locator('[data-testid="confirm-text"]').waitFor({ state: "hidden" });
    check((await readNumber("mock-create-count")) === 0, "取消后不应产生写请求");

    await locator("rule-doors").fill("50");
    await clickSave();
    await locator("confirm-text").waitFor({ state: "visible" });
    await page.waitForTimeout(400);
    await screenshot("confirm-enable-dialog.png");
    await page.getByRole("button", { name: "取消" }).click();
    await page.locator('[data-testid="confirm-text"]').waitFor({ state: "hidden" });
    check((await readNumber("mock-create-count")) === 0, "50 取消后不应产生写请求");

    // 历史折叠与自动展开
    await locator("history-toggle-standard").click();
    await locator("history-list-standard").waitFor({ state: "visible" });
    check(
      (await locator("history-item-standard").count()) ===
        groups.find((group) => group.level.code === "standard").history.length,
      "标准会员历史条数应等于 mock 派生值"
    );
    check((await locator("history-toggle-standard").getAttribute("aria-expanded")) === "true", "展开后 aria-expanded 应为 true");
    const standardHistory = groups.find((group) => group.level.code === "standard").history;
    for (const [index, rule] of standardHistory.entries()) {
      const text = (await locator("history-item-standard").nth(index).innerText()).replace(/\s+/g, " ");
      const categories = rule.categoryIds
        .map((id) => SOURCE.categories.find((category) => category.id === id)?.name ?? id)
        .join("、");
      check(text.includes(`${rule.doorsPerPeriod} 门/期`), `标准历史第 ${index + 1} 项门数应与 mock 一致`);
      check(text.includes(`生效 ${rule.effectiveDate}`), `标准历史第 ${index + 1} 项生效日应与 mock 一致`);
      check(text.includes(`类别： ${categories}`) || text.includes(`类别：${categories}`), `标准历史第 ${index + 1} 项类别应与 mock 一致`);
      check(text.includes(`停用于 ${formatDateTime(rule.disabledAt)}`), `标准历史第 ${index + 1} 项停用时间应与 mock 一致`);
      check(text.includes(`操作人 ${rule.disabledBy}`), `标准历史第 ${index + 1} 项操作人应与 mock 一致`);
    }
    await locator("history-toggle-professional").click();
    await locator("history-list-professional").waitFor({ state: "visible" });
    check((await locator("history-item-professional").count()) === 1, "专业会员历史条数应为 1");
    const professionalRule = groups.find((group) => group.level.code === "professional").history[0];
    const professionalText = (await locator("history-item-professional").innerText()).replace(/\s+/g, " ");
    check(professionalText.includes(`${professionalRule.doorsPerPeriod} 门/期`), "专业历史门数应与 mock 一致");
    check(professionalText.includes(`停用于 ${formatDateTime(professionalRule.disabledAt)}`), "专业历史停用时间应与 mock 一致");
    check(professionalText.includes(`操作人 ${professionalRule.disabledBy}`), "专业历史操作人应与 mock 一致");
    await screenshot("entitlements-groups.png", { fullPage: true });
    await locator("history-toggle-standard").click();
    await locator("history-list-standard").waitFor({ state: "hidden" });
    check((await locator("history-item-standard").count()) === 0, "再次点击后标准会员历史应收起");

    await elementScreenshot("level-card-enterprise", "entitlements-no-history.png");
    await elementScreenshot("level-card-strategic", "entitlements-empty.png");

    // 启用成功：旧规则自动停用，扣减汇总不变，修改人/时间刷新
    await locator("rule-level").selectOption("lvl-professional");
    await locator("rule-doors").fill("30");
    await setCategory("cat-seminar", true);
    await setCategory("cat-workshop", true);
    await locator("rule-effective-date").fill(TODAY);
    await clickSave();
    await locator("confirm-text").waitFor({ state: "visible" });
    await page.getByRole("button", { name: "确认启用" }).click();
    await locator("save-notice").waitFor({ state: "visible" });
    check((await readNumber("mock-create-count")) === 1, "启用成功后 mock 写请求计数应为 1");
    check((await readText("rule-doors-professional")).replace(/\s+/g, "") === "30门/期", "启用后专业会员门数应为 30");
    check(
      (await readText("rule-modifier-professional")) === "林知夏 · 2026-11-25 10:00",
      "启用后最近修改人/时间应刷新为当前账号与固定时间"
    );
    check(
      (await locator("history-item-professional").count()) === 2,
      "启用后原规则应进入历史，历史条数 +1"
    );
    const newHistoryText = (await locator("history-item-professional").nth(0).innerText()).replace(/\s+/g, " ");
    check(newHistoryText.includes("24 门/期"), "进入历史的新项应保留原规则门数 24");
    check(newHistoryText.includes(`停用于 ${formatDateTime(FIXED_TIME)}`), "进入历史的新项应记录固定停用时间");
    check(newHistoryText.includes("操作人 林知夏"), "进入历史的新项应记录当前操作人");
    const retainedHistoryText = (await locator("history-item-professional").nth(1).innerText()).replace(/\s+/g, " ");
    check(retainedHistoryText.includes(`${professionalRule.doorsPerPeriod} 门/期`), "原有历史项不应被篡改");
    check((await locator("history-toggle-professional").getAttribute("aria-expanded")) === "true", "启用后该等级历史应自动展开");
    check(
      (await readText("deduction-professional")).includes("本期已扣减 15 门"),
      "启用新规则不应改变已扣减记录汇总"
    );

    // AC3：运营专员无菜单，直达 403
    await locator("account-switcher").selectOption("acc-zhou");
    await locator("forbidden-page").waitFor({ state: "visible" });
    check((await locator("nav-entitlements").count()) === 0, "运营专员不应看到会籍权益菜单");
    check(!(await page.locator(".sidebar").innerText()).includes("会籍权益门数规则"), "运营专员侧栏不应出现会籍权益菜单文案");
    check((await readText("forbidden-account")) === "周雨桐", "403 页应显示当前运营专员账号");
    check((await readText("forbidden-permission")) === "academy.entitlement.config", "403 页应显示缺失权限名");
    check((await page.locator('[data-testid^="level-card-"]').count()) === 0, "403 时不应渲染任何等级卡片");
    await screenshot("forbidden-403.png");

    // 精确匹配回归：只持有相近权限（config.read）的账号也不得看到菜单或进入配置页
    await locator("account-switcher").selectOption("acc-near");
    await locator("forbidden-page").waitFor({ state: "visible" });
    check((await locator("nav-entitlements").count()) === 0, "相近权限账号不应看到会籍权益菜单");
    check((await readText("forbidden-account")) === "唐近", "403 页应显示相近权限账号");
    check((await readText("forbidden-permission")) === "academy.entitlement.config", "相近权限账号仍应以精确权限名提示");
    check((await page.locator('[data-testid^="level-card-"]').count()) === 0, "相近权限账号不得渲染等级卡片");
    await page.goto(`${BASE_URL}${ENTRY}`, { waitUntil: "domcontentloaded" });
    await locator("forbidden-page").waitFor({ state: "visible" });
    check((await locator("nav-entitlements").count()) === 0, "相近权限账号直达仍应 403");

    await page.goto(`${BASE_URL}${ENTRY}`, { waitUntil: "domcontentloaded" });
    await locator("forbidden-page").waitFor({ state: "visible" });
    check((await page.locator('[data-testid^="level-card-"]').count()) === 0, "相近权限账号再次直达仍应 403");
    await page.reload({ waitUntil: "domcontentloaded" });
    await locator("forbidden-page").waitFor({ state: "visible" });
    check((await locator("nav-entitlements").count()) === 0, "刷新后菜单仍不可见（身份从 localStorage 恢复）");

    // 未来生效日期：登记待生效，不提前停用当前规则（回归 M1）
    await page.goto(`${BASE_URL}/academy`, { waitUntil: "domcontentloaded" });
    await locator("account-switcher").selectOption("acc-lin");
    await page.goto(`${BASE_URL}${ENTRY}`, { waitUntil: "domcontentloaded" });
    await locator("level-groups").waitFor({ state: "visible" });
    const standardDoorsBefore = (await readText("rule-doors-standard")).replace(/\s+/g, "");
    await locator("rule-level").selectOption("lvl-standard");
    await locator("rule-doors").fill("20");
    await setCategory("cat-seminar", true);
    await locator("rule-effective-date").fill("2027-03-01");
    await clickSave();
    await locator("confirm-text").waitFor({ state: "visible" });
    check((await readText("confirm-defer")).includes("2027-03-01"), "未来日期确认弹窗应说明生效日与当前规则保留");
    await page.getByRole("button", { name: "确认启用" }).click();
    await locator("rule-pending-standard").waitFor({ state: "visible" });
    check((await readText("rule-pending-standard")).includes("20 门/期"), "未来规则应进入待生效列表");
    check(
      (await readText("rule-doors-standard")).replace(/\s+/g, "") === standardDoorsBefore,
      "未来规则不应改变当前生效门数"
    );
    check((await locator("history-item-standard").count()) === 0, "未来规则不应使当前规则进入历史");

    if (externalRequests.length > 0) {
      fail(`检测到未声明的外部请求（共 ${externalRequests.length} 条）：${externalRequests.slice(0, 5).join(" | ")}`);
    }

    const expectedScreens = [
      "entitlements-groups.png",
      "door-51-range.png",
      "forbidden-403.png",
      "entitlements-no-history.png",
      "entitlements-empty.png",
      "confirm-enable-dialog.png"
    ];
    for (const name of expectedScreens) {
      check(fs.existsSync(path.join(SCREEN_DIR, name)), `缺少证据截图 ${name}`);
    }
    check(consoleErrors.length === 0, `页面 console/page 错误：${consoleErrors.join(" | ")}`);

    const result = {
      passed: true,
      assertions,
      checks,
      fixedTime: FIXED_TIME.toISOString(),
      derivedFrom: "mock/entitlements.json",
      screenshots,
      consoleErrors,
      finishedAt: new Date().toISOString()
    };
    fs.writeFileSync(path.join(ARTIFACT_DIR, "e2e-result.json"), JSON.stringify(result, null, 2));
    console.log(`RESULT: PASS e2e 断言 ${assertions} 项，截图 ${screenshots.length} 张。`);
    console.log(`覆盖：权限菜单/403 直达、0/50/51 边界、类别≥1、过去日期、确认文案、历史折叠、启用后停用与扣减不变。`);
  } finally {
    if (browser) await browser.close();
    server.kill();
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (serverLog.trim()) {
      console.log("--- preview log tail ---");
      console.log(serverLog.trim().split("\n").slice(-8).join("\n"));
    }
  }
}

main().catch((error) => {
  console.error(`FAIL e2e：${error.message}`);
  if (consoleErrors.length > 0) console.error(`页面错误：${consoleErrors.join(" | ")}`);
  process.exit(1);
});