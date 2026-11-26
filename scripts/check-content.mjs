import fs from "node:fs";
import path from "node:path";
import {
  REPO_ROOT,
  isTextFile,
  scanRepository,
  sha256File,
  walkFiles
} from "./acceptance-lib.mjs";

const errors = [];
const fail = (message) => errors.push(message);
const exists = (rel) => fs.existsSync(path.join(REPO_ROOT, rel));

const requiredFiles = [
  "README.md",
  "mock/README.md",
  "mock/entitlements.json",
  "src/pages/EntitlementsPage.tsx",
  "src/domain/entitlements.ts",
  "src/domain/permissions.ts",
  "src/api/mockApi.ts",
  "src/components/ForbiddenPage.tsx",
  "scripts/e2e.mjs",
  "scripts/run_acceptance.mjs"
];
for (const rel of requiredFiles) {
  if (!exists(rel)) fail(`缺少必需文件 ${rel}`);
}

const packageJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
const allowedDependencies = new Set(["react", "react-dom", "react-router-dom", "tdesign-react"]);
const allowedDevDependencies = new Set([
  "@types/react",
  "@types/react-dom",
  "@vitejs/plugin-react",
  "playwright-core",
  "typescript",
  "vite",
  "vitest"
]);
for (const name of Object.keys(packageJson.dependencies ?? {})) {
  if (!allowedDependencies.has(name)) fail(`依赖白名单外：dependencies.${name}`);
}
for (const name of Object.keys(packageJson.devDependencies ?? {})) {
  if (!allowedDevDependencies.has(name)) fail(`依赖白名单外：devDependencies.${name}`);
}
if (!allowedDependencies.has("tdesign-react")) fail("缺少 TDesign 依赖");
for (const scriptName of ["dev", "build", "typecheck", "test", "e2e", "verify", "check"]) {
  if (!packageJson.scripts?.[scriptName]) fail(`package.json 缺少脚本 ${scriptName}`);
}

const readme = exists("README.md") ? fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf8") : "";
for (const heading of ["Mock 对接点", "权限对接点", "运行", "测试", "验收"]) {
  if (!readme.includes(heading)) fail(`README.md 缺少章节：${heading}`);
}

const allFiles = walkFiles(REPO_ROOT);
const forbiddenDirs = ["miniprogram", "server", "backend", ".git"];
for (const dir of forbiddenDirs) {
  if (allFiles.some((rel) => rel === dir || rel.startsWith(`${dir}/`))) {
    fail(`不应出现目录/内容：${dir}`);
  }
}
for (const rel of allFiles) {
  const ext = path.extname(rel).toLowerCase();
  if ([".py", ".wxml", ".wxss", ".java", ".go", ".sql"].includes(ext)) {
    fail(`不应出现后端/小程序文件：${rel}`);
  }
}

const findings = scanRepository(REPO_ROOT);
for (const finding of findings) {
  fail(`${finding.path} 命中「${finding.label}」：${finding.sample}`);
}

// 二进制证据（截图/录屏）也要扫可见 ASCII 串：防止把 URL/手机号/邮箱/客户名藏进 PNG tEXt 或 WebM 元数据。
const binaryExts = new Set([".png", ".jpg", ".jpeg", ".webp", ".webm", ".gif"]);
const platformPattern = new RegExp(["claw", "hunt"].join(""), "i");
for (const rel of allFiles) {
  if (!binaryExts.has(path.extname(rel).toLowerCase())) continue;
  const latin = fs.readFileSync(path.join(REPO_ROOT, rel)).toString("latin1");
  for (const run of latin.match(/[\x20-\x7e]{6,}/g) ?? []) {
    if (
      /https?:\/\/|www\./i.test(run) ||
      /(?<!\d)1[3-9]\d{9}(?!\d)/.test(run) ||
      /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(run) ||
      platformPattern.test(run)
    ) {
      fail(`二进制文件 ${rel} 含可疑文本：${run.slice(0, 60)}`);
    }
  }
}

const screens = [
  "entitlements-groups.png",
  "door-51-range.png",
  "forbidden-403.png",
  "entitlements-no-history.png",
  "entitlements-empty.png",
  "confirm-enable-dialog.png"
];
for (const screen of screens) {
  if (!exists(`docs/screens/${screen}`)) {
    console.log(`INFO 截图尚未生成（e2e 阶段会生成）：docs/screens/${screen}`);
  }
}

// e2e 结果与落盘截图必须一致且哈希互异：只校验“文件存在”不足以证明截图没有被替换。
const e2eResultPath = path.join(REPO_ROOT, "artifacts", "e2e-result.json");
if (fs.existsSync(e2eResultPath)) {
  let e2e;
  try {
    e2e = JSON.parse(fs.readFileSync(e2eResultPath, "utf8"));
  } catch (error) {
    fail(`artifacts/e2e-result.json 无法解析：${error.message}`);
  }
  const recorded = Array.isArray(e2e?.screenshots) ? e2e.screenshots : [];
  if (recorded.length < 6) fail(`e2e-result 记录截图不足 6 张：${recorded.length}`);
  const seen = new Map();
  for (const shot of recorded) {
    const absolute = path.join(REPO_ROOT, shot.path);
    if (!fs.existsSync(absolute)) {
      fail(`e2e 记录的截图不存在：${shot.path}`);
      continue;
    }
    const actual = sha256File(absolute);
    if (actual !== shot.sha256) fail(`截图哈希与 e2e 记录不一致：${shot.path}`);
    if (seen.has(actual)) fail(`截图哈希重复：${shot.path} 与 ${seen.get(actual)}`);
    else seen.set(actual, shot.path);
  }
}

// 已交付（PASS）的候选必须能用“只校验、不重跑”的方式复核证据；替换截图/篡改 acceptance 会在这里失败。
const acceptancePath = path.join(REPO_ROOT, "artifacts", "acceptance.json");
if (fs.existsSync(acceptancePath)) {
  const acceptance = JSON.parse(fs.readFileSync(acceptancePath, "utf8"));
  if (acceptance.status === "PASS" && acceptance.passed === true) {
    const entries = Array.isArray(acceptance.evidence) ? acceptance.evidence : [];
    if (entries.length === 0) fail("acceptance.json 标记 PASS 但 evidence 为空");
    const hashes = new Map();
    for (const entry of entries) {
      const absolute = path.join(REPO_ROOT, entry.path);
      if (!fs.existsSync(absolute)) {
        fail(`acceptance 证据不存在：${entry.path}`);
        continue;
      }
      const digest = sha256File(absolute);
      if (digest !== entry.sha256) fail(`acceptance 证据哈希被篡改：${entry.path}`);
      if (fs.statSync(absolute).size !== entry.bytes) fail(`acceptance 证据字节被篡改：${entry.path}`);
      if (hashes.has(digest)) fail(`acceptance 证据哈希重复：${entry.path} 与 ${hashes.get(digest)}`);
      else hashes.set(digest, entry.path);
    }
  }
}

if (errors.length > 0) {
  console.error("FAIL 内容与仓库审计未通过：");
  for (const error of errors) console.error(` - ${error}`);
  process.exit(1);
}

const scanned = allFiles.filter((rel) => isTextFile(rel)).length;
console.log(`RESULT: PASS 内容审计通过；扫描 ${scanned} 个文本文件、${allFiles.length} 个仓库文件；依赖白名单、README 章节、后端/小程序边界、敏感信息与绝对路径均无违规。`);