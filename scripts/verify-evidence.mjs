import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { REPO_ROOT, sha256File } from "./acceptance-lib.mjs";

const errors = [];
const acceptancePath = path.join(REPO_ROOT, "artifacts", "acceptance.json");
const e2ePath = path.join(REPO_ROOT, "artifacts", "e2e-result.json");
const manifestPath = path.join(REPO_ROOT, "MANIFEST.sha256");

function readManifest() {
  const map = new Map();
  if (!fs.existsSync(manifestPath)) return map;
  for (const line of fs.readFileSync(manifestPath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^([0-9a-f]{64})\s{2}(.+)$/);
    if (match) map.set(match[2].replaceAll("\\", "/"), match[1]);
  }
  return map;
}

const EXPECTED_ASSERTIONS = 101;
const REQUIRED_CHECKS = [
  "运营专员不应看到会籍权益菜单",
  "403 页应显示缺失权限名",
  "相近权限账号不应看到会籍权益菜单",
  "相近权限账号不得渲染等级卡片",
  "相近权限账号直达仍应 403",
  "相近权限账号再次直达仍应 403"
];

/** 去掉注释后再做静态锚点/计数，防止把原文塞进注释或补注释骗过计数。 */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** 纯 Node 解析 PNG 的 IHDR/IDAT，拒绝纯色（如白图）与无法解析的文件。 */
function pngLooksLikeScreenshot(file) {
  const buffer = fs.readFileSync(file);
  if (buffer.length < 33 || buffer.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") return "不是 PNG";
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  const bitDepth = buffer[24];
  const colorType = buffer[25];
  if (width < 100 || height < 100) return `尺寸过小：${width}x${height}`;
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) return `不支持的 PNG 编码：depth=${bitDepth} colorType=${colorType}`;
  const idat = [];
  let offset = 8;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    if (type === "IDAT") idat.push(buffer.subarray(offset + 8, offset + 8 + length));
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
  if (distinct.size < 16) return `画面近似纯色（${distinct.size} 种字节值）`;
  return null;
}

function withinWindow(value, started, finished) {
  const stamp = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(stamp) && stamp >= started - 60000 && stamp <= finished + 120000;
}

if (!fs.existsSync(acceptancePath)) errors.push("缺少 artifacts/acceptance.json");
else if (!fs.existsSync(e2ePath)) errors.push("缺少 artifacts/e2e-result.json");
else {
  const acceptance = JSON.parse(fs.readFileSync(acceptancePath, "utf8"));
  const e2e = JSON.parse(fs.readFileSync(e2ePath, "utf8"));
  const started = Date.parse(acceptance.startedAt);
  const finished = Date.parse(acceptance.finishedAt);
  if (acceptance.status !== "PASS" || acceptance.passed !== true) errors.push("acceptance.json 不是 PASS 状态");
  if (!Number.isFinite(started) || !Number.isFinite(finished) || started >= finished) errors.push("acceptance 起止时间无效");

  const entries = Array.isArray(acceptance.evidence) ? acceptance.evidence : [];
  if (entries.length === 0) errors.push("acceptance.json 的 evidence 为空");
  const manifest = readManifest();
  const seen = new Map();
  for (const entry of entries) {
    const absolute = path.join(REPO_ROOT, entry.path);
    if (!fs.existsSync(absolute)) {
      errors.push(`证据不存在：${entry.path}`);
      continue;
    }
    const digest = sha256File(absolute);
    if (digest !== entry.sha256) errors.push(`证据哈希不符：${entry.path}`);
    const stat = fs.statSync(absolute);
    if (stat.size !== entry.bytes) errors.push(`证据字节不符：${entry.path}`);
    if (manifest.size > 0 && manifest.get(entry.path) !== digest) errors.push(`证据未被 repo/MANIFEST 固定：${entry.path}`);
    if (!withinWindow(entry.generatedAt, started, finished)) errors.push(`证据生成时间不在验收窗口内：${entry.path}`);
    if (stat.mtimeMs < started - 60000 || stat.mtimeMs > finished + 120000) errors.push(`证据文件时间不在验收窗口内：${entry.path}`);
    if (seen.has(digest)) errors.push(`证据哈希重复：${entry.path} 与 ${seen.get(digest)}`);
    else seen.set(digest, entry.path);
  }

  const recorded = Array.isArray(e2e.screenshots) ? e2e.screenshots : [];
  if (recorded.length < 6) errors.push(`e2e 记录截图不足 6 张：${recorded.length}`);
  for (const shot of recorded) {
    const actual = entries.find((entry) => entry.path === shot.path);
    if (!actual) {
      errors.push(`e2e 截图未进入 evidence：${shot.path}`);
      continue;
    }
    const absolute = path.join(REPO_ROOT, shot.path);
    if (!fs.existsSync(absolute) || sha256File(absolute) !== shot.sha256) {
      errors.push(`e2e 截图在交付后未被保留：${shot.path}`);
    }
    const shapeError = pngLooksLikeScreenshot(absolute);
    if (shapeError) errors.push(`截图内容不可信：${shot.path}（${shapeError}）`);
    if (shot.path.endsWith("forbidden-403.png")) {
      const header = fs.readFileSync(absolute).subarray(0, 24);
      const width = header.readUInt32BE(16);
      const height = header.readUInt32BE(20);
      if (width !== 1440 || height !== 1100) errors.push(`403 截图尺寸不是 1440×1100：${shot.path}（${width}×${height}）`);
    }
  }

  const labels = Array.isArray(e2e.checks) ? e2e.checks : [];
  if (acceptance.assertions !== e2e.assertions) errors.push(`acceptance 断言数不符：${acceptance.assertions} != ${e2e.assertions}`);
  if (e2e.assertions !== EXPECTED_ASSERTIONS) errors.push(`e2e 断言数 ${e2e.assertions} != 基线 ${EXPECTED_ASSERTIONS}`);
  if (labels.length !== e2e.assertions) errors.push(`e2e 断言记录不完整：assertions=${e2e.assertions} checks=${labels.length}`);
  for (const label of REQUIRED_CHECKS) {
    if (!labels.includes(label)) errors.push(`e2e 缺少关键断言：${label}`);
  }
  for (const label of labels) {
    if (typeof label !== "string" || label.trim() === "" || label === "x") errors.push("e2e 断言标签为空或占位符");
  }
  const permissionsPath = path.join(REPO_ROOT, "src", "domain", "permissions.ts");
  const permissionsSource = fs.existsSync(permissionsPath) ? fs.readFileSync(permissionsPath, "utf8") : "";
  if (!/\.includes\(\s*permission\s*\)/.test(permissionsSource)) errors.push("permissions.ts 未使用精确权限匹配 includes(permission)");
  if (/\.startsWith\(\s*permission\s*\)/.test(permissionsSource)) errors.push("permissions.ts 使用前缀匹配 startsWith(permission)");
  const e2eSource = fs.existsSync(path.join(REPO_ROOT, "scripts", "e2e.mjs")) ? stripComments(fs.readFileSync(path.join(REPO_ROOT, "scripts", "e2e.mjs"), "utf8")) : "";
  for (const label of REQUIRED_CHECKS) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const call = e2eSource.match(new RegExp(`check\\(([^,\\n]+),\\s*"${escaped}"\\s*\\)`));
    if (!call) errors.push(`关键断言未以真实 check 调用出现：${label}`);
    else if (/^(true|1|!0)$/.test(call[1].trim())) errors.push(`关键断言条件为恒真：${label}`);
  }
  const permissionTestPath = path.join(REPO_ROOT, "src", "domain", "permissions.test.ts");
  const permissionTest = fs.existsSync(permissionTestPath) ? stripComments(fs.readFileSync(permissionTestPath, "utf8")) : "";
  for (const anchor of [
    'expect(canConfigureEntitlements(byId("acc-lin"))).toBe(true)',
    'expect(canConfigureEntitlements(byId("acc-zhou"))).toBe(false)',
    'expect(canConfigureEntitlements(near)).toBe(false)',
    'expect(hasPermission(nearMiss, ENTITLEMENT_CONFIG_PERMISSION)).toBe(false)'
  ]) {
    if (!permissionTest.includes(anchor)) errors.push(`权限单测缺少有效断言：${anchor}`);
  }
  const testSources = [];
  const visit = (dir) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const absolute = path.join(dir, item.name);
      if (item.isDirectory()) visit(absolute);
      else if (item.name.endsWith(".test.ts")) testSources.push(absolute);
    }
  };
  visit(path.join(REPO_ROOT, "src"));
  const sourceTestCount = testSources.reduce((sum, file) => sum + (stripComments(fs.readFileSync(file, "utf8")).match(/\bit\s*\(/g) ?? []).length, 0);
  if (acceptance.tests_passed !== sourceTestCount) errors.push(`acceptance 单测数不符：${acceptance.tests_passed} != 源码 ${sourceTestCount}`);
}

if (errors.length > 0) {
  console.error("FAIL 证据只读校验未通过：");
  for (const error of errors) console.error(` - ${error}`);
  process.exit(1);
}
console.log("RESULT: PASS 证据只读校验通过（acceptance / MANIFEST / 截图内容 / e2e-result / 计数 / 时间窗）。");
