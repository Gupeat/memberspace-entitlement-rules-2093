import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import zlib from "node:zlib";
import { REPO_ROOT, sha256File, verifyEvidenceEntries, walkFiles } from "./acceptance-lib.mjs";

/** 解析 PNG 的 IHDR/IDAT：截图必须是真实渲染画面，不接受纯色占位图。 */
function pngScreenshotProblem(file) {
  const buffer = fs.readFileSync(file);
  if (buffer.length < 33 || buffer.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") return "不是 PNG";
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (width < 100 || height < 100) return `尺寸过小：${width}x${height}`;
  if (buffer[24] !== 8 || (buffer[25] !== 6 && buffer[25] !== 2)) return "不支持的 PNG 编码";
  const idat = [];
  let offset = 8;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    if (buffer.toString("ascii", offset + 4, offset + 8) === "IDAT") idat.push(buffer.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  if (idat.length === 0) return "缺少 IDAT";
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(idat));
  } catch (error) {
    return `IDAT 无法解压：${error.message}`;
  }
  const distinct = new Set();
  for (let index = 0; index < raw.length; index += Math.max(1, Math.floor(raw.length / 5000))) distinct.add(raw[index]);
  return distinct.size < 16 ? `画面近似纯色（${distinct.size} 种字节值）` : null;
}

const ARTIFACT_DIR = path.join(REPO_ROOT, "artifacts");
const LOG_DIR = path.join(ARTIFACT_DIR, "logs");
const STARTED_AT_MS = Date.now();
const STARTED_AT = new Date(STARTED_AT_MS).toISOString();

const EVIDENCE_FILES = [
  "docs/screens/entitlements-groups.png",
  "docs/screens/door-51-range.png",
  "docs/screens/forbidden-403.png",
  "docs/screens/entitlements-no-history.png",
  "docs/screens/entitlements-empty.png",
  "docs/screens/confirm-enable-dialog.png",
  "artifacts/e2e-result.json"
];

const STEPS = [
  {
    id: "data",
    title: "数据审计（独立读取 mock JSON）",
    label: "node scripts/check-entitlements.mjs",
    command: [process.execPath, "scripts/check-entitlements.mjs"]
  },
  {
    id: "negative",
    title: "负例校验（坏数据/坏文本/坏证据必须被拒绝）",
    label: "node scripts/negative-checks.mjs",
    command: [process.execPath, "scripts/negative-checks.mjs"]
  },
  {
    id: "content",
    title: "内容审计（依赖白名单/敏感信息/绝对路径/边界）",
    label: "node scripts/check-content.mjs",
    command: [process.execPath, "scripts/check-content.mjs"]
  },
  {
    id: "build",
    title: "生产构建（先做 TypeScript 类型检查）",
    label: "node scripts/build.mjs",
    command: [process.execPath, "scripts/build.mjs"]
  },
  {
    id: "typecheck",
    title: "独立类型检查",
    label: "node scripts/typecheck.mjs",
    command: [process.execPath, "scripts/typecheck.mjs"]
  },
  {
    id: "unit",
    title: "单元测试（权限/边界/确认文案/分组/写计数）",
    label: "node node_modules/vitest/vitest.mjs run",
    command: [process.execPath, "node_modules/vitest/vitest.mjs", "run"]
  },
  {
    id: "e2e",
    title: "端到端验收（Playwright + 固定时钟 + 6 张证据截图）",
    label: "node scripts/e2e.mjs --fast",
    command: [process.execPath, "scripts/e2e.mjs", "--fast"]
  },
  {
    id: "content-final",
    title: "最终内容审计（含本轮日志、e2e 结果与转义文本）",
    label: "node scripts/check-content.mjs --final",
    command: [process.execPath, "scripts/check-content.mjs", "--final"]
  }
];

function sanitize(text) {
  let output = String(text ?? "");
  const variants = new Set([
    REPO_ROOT,
    REPO_ROOT.split("\\").join("/"),
    REPO_ROOT.split("/").join("\\")
  ]);
  for (const variant of variants) output = output.split(variant).join("<repo>");
  // 交付日志不出现协议头：只保留主机/端口，避免外部 URL 字样进入候选包。
  output = output.replace(/\bhttps?:\/\//gi, "");
  return output.replace(/\r\n/g, "\n").trim();
}

function formatLocal(iso) {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).format(new Date(iso));
}

function writeReports(state) {
  const passed = state.passed === true;
  const statusText = state.status === "RUNNING" ? "FAIL（运行中，尚未完成）" : passed ? "PASS" : "FAIL";
  const failedSteps = state.steps.filter((step) => step.status !== "PASS");
  const lines = [
    "# 验收报告",
    "",
    `状态：**${statusText}**`,
    "",
    `- 开始时间：${formatLocal(state.startedAt)}（Asia/Shanghai）`,
    `- 结束时间：${state.finishedAt ? formatLocal(state.finishedAt) : "尚未结束"}`,
    `- 通过步骤：${state.steps.filter((step) => step.status === "PASS").length}/${state.steps.length}`,
    `- 证据文件：${state.evidence.length}`,
    ""
  ];

  if (state.steps.length > 0) {
    lines.push("## 执行步骤", "", "| # | 步骤 | 结果 | 耗时 | 日志 |", "| --- | --- | --- | --- | --- |");
    state.steps.forEach((step, index) => {
      lines.push(
        `| ${index + 1} | ${step.title} | ${step.status} | ${step.durationMs} ms | ${step.logPath ? `[\`${step.logPath}\`](${step.logPath})` : "-"} |`
      );
    });
    lines.push("");
  }

  if (failedSteps.length > 0) {
    lines.push("## 失败摘要", "");
    for (const step of failedSteps) {
      lines.push(`### ${step.id} · ${step.title}`, "", "\`\`\`text", (step.outputTail || "无输出").slice(0, 4000), "\`\`\`", "");
    }
  }

  if (state.evidence.length > 0) {
    lines.push("## 证据（SHA-256 / 字节 / 生成时间）", "", "| 文件 | SHA-256 | 字节 | 生成时间 |", "| --- | --- | --- | --- |");
    for (const entry of state.evidence) {
      lines.push(
        `| [\`${entry.path}\`](${entry.path}) | \`${entry.sha256}\` | ${entry.bytes} | ${formatLocal(new Date(entry.generatedAt).toISOString())} |`
      );
    }
    lines.push("");
  }

  lines.push(
    "## 验收点",
    "",
    "- AC1：多等级当前规则与可折叠历史 → `docs/screens/entitlements-groups.png`",
    "- AC2：门数 51 无法保存并提示 0–50 → `docs/screens/door-51-range.png`",
    "- AC3：运营专员直达 403 → `docs/screens/forbidden-403.png`",
    "- 扩展：空状态、无历史状态、启用确认文案 → 其余三张截图",
    "",
    "## 复现",
    "",
    "```bash",
    "pnpm verify",
    "```",
    "",
    "脚本会先写入 RUNNING/FAIL，再执行全部步骤；所有截图与结果文件必须由本次运行新生成，哈希、字节数与生成时间均从文件重新计算。",
    ""
  );

  state.evidence_manifest = "artifacts/evidence.json";
  fs.writeFileSync(path.join(ARTIFACT_DIR, "acceptance.json"), JSON.stringify(state, null, 2));
  fs.writeFileSync(path.join(REPO_ROOT, "ACCEPTANCE.md"), lines.join("\n"));
}

/**
 * 证据清单：列出验收 JSON 与全部证据的相对路径、SHA-256、字节数。
 * 机器门禁按此清单逐文件复核（含 acceptance.json 自身）。
 */
function writeEvidenceManifest(state) {
  const files = [];
  const add = (rel) => {
    const absolute = path.join(REPO_ROOT, rel);
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) return;
    files.push({ path: rel, sha256: sha256File(absolute), bytes: fs.statSync(absolute).size });
  };
  add("artifacts/acceptance.json");
  for (const entry of state.evidence) add(entry.path);
  const doc = { count: files.length, files, missing: [] };
  fs.writeFileSync(path.join(ARTIFACT_DIR, "evidence.json"), JSON.stringify(doc, null, 2) + "\n");
  return doc.count;
}

function collectEvidence() {
  const evidence = [];
  for (const rel of EVIDENCE_FILES) {
    const absolute = path.join(REPO_ROOT, rel);
    if (!fs.existsSync(absolute)) continue;
    const stat = fs.statSync(absolute);
    if (!stat.isFile()) continue;
    evidence.push({
      path: rel,
      sha256: sha256File(absolute),
      bytes: stat.size,
      generatedAt: Math.round(stat.mtimeMs)
    });
  }
  return evidence;
}

function main() {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const state = {
    passed: false,
    status: "RUNNING",
    startedAt: STARTED_AT,
    finishedAt: null,
    steps: [],
    evidence: [],
    failedSteps: []
  };
  writeReports(state);
  console.log("STEP 0 写入 RUNNING/FAIL 初始报告（ensure FAIL before PASS）");

  for (const step of STEPS) {
    const stepStarted = Date.now();
    const result = spawnSync(step.command[0], step.command.slice(1), {
      cwd: REPO_ROOT,
      env: { ...process.env, BROWSER: "none", CI: "1" },
      encoding: "utf8",
      timeout: 300000,
      maxBuffer: 64 * 1024 * 1024
    });
    const durationMs = Date.now() - stepStarted;
    const output = sanitize([result.stdout, result.stderr].filter(Boolean).join("\n"));
    const logRel = `artifacts/logs/${step.id}.log`;
    fs.writeFileSync(
      path.join(REPO_ROOT, logRel),
      [`$ ${step.label}`, `# exit=${result.status ?? "null"}`, `# duration=${durationMs}ms`, "", output, ""].join("\n")
    );
    const status = result.status === 0 ? "PASS" : "FAIL";
    state.steps.push({
      id: step.id,
      title: step.title,
      command: step.label,
      status,
      result: status,
      exitCode: result.status,
      exit_code: result.status,
      durationMs,
      logPath: logRel,
      outputTail: output.split("\n").slice(-30).join("\n")
    });
    console.log(`${status === "PASS" ? "[PASS]" : "[FAIL]"} ${step.id} · ${step.title} · ${durationMs}ms`);
    if (status !== "PASS") {
      console.log(output.split("\n").slice(-20).join("\n"));
    }
  }

  const evidence = collectEvidence();
  const verification = verifyEvidenceEntries(evidence, STARTED_AT_MS, {
    required: EVIDENCE_FILES.map((item) => path.basename(item))
  });
  // e2e 结果与交付证据必须逐项一致：防止把截图替换成另一张图后仍 PASS。
  const e2ePath = path.join(REPO_ROOT, "artifacts", "e2e-result.json");
  if (fs.existsSync(e2ePath)) {
    try {
      const e2e = JSON.parse(fs.readFileSync(e2ePath, "utf8"));
      const recorded = Array.isArray(e2e.screenshots) ? e2e.screenshots : [];
      if (recorded.length < 6) verification.errors.push(`e2e-result 记录截图不足 6 张：${recorded.length}`);
      const requiredChecks = [
        "运营专员不应看到会籍权益菜单",
        "403 页应显示缺失权限名",
        "相近权限账号不应看到会籍权益菜单",
        "相近权限账号不得渲染等级卡片",
        "相近权限账号直达仍应 403",
        "相近权限账号再次直达仍应 403"
      ];
      const labels = Array.isArray(e2e.checks) ? e2e.checks : [];
      const missingChecks = requiredChecks.filter((label) => !labels.includes(label));
      if (missingChecks.length > 0) verification.errors.push(`e2e 缺少关键断言：${missingChecks.join("、")}`);
      if (!Number.isInteger(e2e.assertions) || e2e.assertions < 101) verification.errors.push(`e2e 断言数低于基线：${e2e.assertions}`);
      if (labels.length !== e2e.assertions) verification.errors.push(`e2e 断言记录不完整：assertions=${e2e.assertions} checks=${labels.length}`);
      const seen = new Map();
      for (const shot of recorded) {
        const actual = evidence.find((entry) => entry.path === shot.path);
        if (!actual) {
          verification.errors.push(`e2e 截图未进入证据清单：${shot.path}`);
          continue;
        }
        if (actual.sha256 !== shot.sha256) verification.errors.push(`e2e 截图哈希被替换：${shot.path}`);
        if (actual.bytes !== shot.bytes) verification.errors.push(`e2e 截图字节被替换：${shot.path}`);
        if (seen.has(actual.sha256)) verification.errors.push(`截图哈希重复：${shot.path} 与 ${seen.get(actual.sha256)}`);
        else seen.set(actual.sha256, shot.path);
        const pngProblem = pngScreenshotProblem(path.join(REPO_ROOT, shot.path));
        if (pngProblem) verification.errors.push(`截图内容不可信：${shot.path}（${pngProblem}）`);
      }
      for (const entry of evidence) {
        if (entry.path.endsWith(".png") && !recorded.some((shot) => shot.path === entry.path)) {
          verification.errors.push(`证据中的截图未被 e2e 记录：${entry.path}`);
        }
      }
      verification.ok = verification.errors.length === 0;
    } catch (error) {
      verification.errors.push(`e2e-result.json 无法解析：${error.message}`);
      verification.ok = false;
    }
  } else {
    verification.errors.push("缺少 artifacts/e2e-result.json");
    verification.ok = false;
  }
  state.steps.push({
    id: "evidence",
    title: "证据校验（SHA-256 / 字节 / 生成时间 / 必需项）",
    command: "internal:verifyEvidenceEntries",
    status: verification.ok ? "PASS" : "FAIL",
    result: verification.ok ? "PASS" : "FAIL",
    exitCode: verification.ok ? 0 : 1,
    exit_code: verification.ok ? 0 : 1,
    durationMs: 0,
    logPath: null,
    outputTail: verification.errors.join("\n")
  });
  console.log(`${verification.ok ? "[PASS]" : "[FAIL]"} evidence · ${verification.errors.length} 个问题`);

  state.evidence = evidence;
  state.failedSteps = state.steps.filter((step) => step.status !== "PASS").map((step) => step.id);
  state.passed = state.failedSteps.length === 0;
  state.status = state.passed ? "PASS" : "FAIL";
  state.finishedAt = new Date().toISOString();

  const e2eResultPath = path.join(REPO_ROOT, "artifacts", "e2e-result.json");
  if (fs.existsSync(e2eResultPath)) {
    try {
      state.e2e = JSON.parse(fs.readFileSync(e2eResultPath, "utf8"));
    } catch {
      state.e2e = { parseError: true };
    }
  }

  // 与 check_candidate.py 的字段约定对齐：一份 acceptance.json 同时供人读与机器门禁。
  state.all_passed = state.passed;
  state.finished_at = state.finishedAt;
  state.tests_passed = (() => {
    const logPath = path.join(REPO_ROOT, "artifacts", "logs", "unit.log");
    if (!fs.existsSync(logPath)) return null;
    const body = fs.readFileSync(logPath, "utf8");
    const match = body.match(/Tests\s+(\d+)\s+passed/) ?? body.match(/(\d+)\s+passed/);
    return match ? Number(match[1]) : null;
  })();
  state.assertions = state.e2e?.assertions ?? null;

  // 测试数与源码中的用例数必须一致：防止“只改文档数字/删用例后仍宣称 N passed”。
  const sourceTestCount = walkFiles(REPO_ROOT)
    .filter((rel) => rel.endsWith(".test.ts"))
    .reduce((sum, rel) => {
      const body = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
      return sum + (body.match(/\bit\s*\(/g) ?? []).length;
    }, 0);
  const minimumTests = {
    "src/domain/permissions.test.ts": 5,
    "src/domain/entitlements.test.ts": 16,
    "src/api/mockApi.test.ts": 4
  };
  const belowMinimum = Object.entries(minimumTests).filter(([rel, minimum]) => {
    const file = path.join(REPO_ROOT, rel);
    if (!fs.existsSync(file)) return true;
    return (fs.readFileSync(file, "utf8").match(/\bit\s*\(/g) ?? []).length < minimum;
  });
  // 只数 it() 挡不住“保留用例名、掏空断言”：关键权限判定必须有可核对的真实断言文本。
  const requiredUnitAnchors = {
    "src/domain/permissions.test.ts": [
      "expect(canConfigureEntitlements(byId(\"acc-lin\"))).toBe(true)",
      "expect(canConfigureEntitlements(byId(\"acc-zhou\"))).toBe(false)",
      "expect(canConfigureEntitlements(near)).toBe(false)",
      "expect(hasPermission(nearMiss, ENTITLEMENT_CONFIG_PERMISSION)).toBe(false)"
    ]
  };
  const missingAnchors = [];
  for (const [rel, snippets] of Object.entries(requiredUnitAnchors)) {
    const file = path.join(REPO_ROOT, rel);
    const body = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    for (const snippet of snippets) {
      if (!body.includes(snippet)) missingAnchors.push(`${rel}: ${snippet}`);
    }
  }
  const countOk = state.tests_passed === sourceTestCount && belowMinimum.length === 0 && missingAnchors.length === 0;
  state.steps.push({
    id: "test-count",
    title: "测试数与源码用例数一致",
    command: "internal:countTests",
    status: countOk ? "PASS" : "FAIL",
    result: countOk ? "PASS" : "FAIL",
    exitCode: countOk ? 0 : 1,
    exit_code: countOk ? 0 : 1,
    durationMs: 0,
    logPath: null,
    outputTail: `tests_passed=${state.tests_passed} source it()=${sourceTestCount} belowMinimum=${belowMinimum.map(([rel]) => rel).join(",") || "none"} missingAnchors=${missingAnchors.join(" | ") || "none"}`
  });
  state.failedSteps = state.steps.filter((step) => step.status !== "PASS").map((step) => step.id);
  state.passed = state.failedSteps.length === 0;
  state.status = state.passed ? "PASS" : "FAIL";
  state.all_passed = state.passed;

  writeReports(state);
  if (state.passed) writeEvidenceManifest(state);
  const failed = state.failedSteps;
  if (state.passed) {
    console.log(`RESULT: PASS 验收全部通过；${state.steps.length} 个步骤、${evidence.length} 份证据（含 SHA-256）、e2e 断言 ${state.e2e?.assertions ?? "?"} 项。`);
  } else {
    console.error(`RESULT: FAIL 未通过步骤：${failed.join(", ")}`);
    console.error("详见 ACCEPTANCE.md 与 artifacts/acceptance.json。");
    process.exitCode = 1;
  }
}

main();