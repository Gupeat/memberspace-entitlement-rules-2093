import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

export function isIsoTimestamp(value) {
  return isNonEmptyString(value) && Number.isFinite(Date.parse(value));
}

export function isUuid(value) {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function isValidCalendarDate(value) {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function sha256Buffer(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

export function sha256File(filePath) {
  return sha256Buffer(fs.readFileSync(filePath));
}

export function uniqueBy(items) {
  return new Set(items).size === items.length;
}

/**
 * 独立数据源校验：直接读 mock/entitlements.json，不经过应用代码。
 * 返回可枚举的 errors，而不是抛异常，便于负例测试断言“确实失败”。
 */
export function validateSnapshot(snapshot) {
  const errors = [];
  const fail = (message) => errors.push(message);
  if (!isPlainObject(snapshot)) return { ok: false, errors: ["snapshot 不是对象"] };

  for (const key of ["org_id", "site_id"]) {
    if (!isUuid(snapshot[key])) fail(`${key} 必须是 UUID`);
  }
  if (!isIsoTimestamp(snapshot.generatedAt)) fail("generatedAt 必须是可解析时间戳");

  const arrays = ["levels", "categories", "accounts", "rules", "deductionSummary"];
  for (const key of arrays) {
    if (!Array.isArray(snapshot[key]) || snapshot[key].length === 0) {
      fail(`${key} 必须是非空数组`);
    }
  }
  if (errors.length > 0) return { ok: false, errors };

  const levelIds = snapshot.levels.map((level) => level.id);
  const categoryIds = snapshot.categories.map((category) => category.id);
  const accountIds = snapshot.accounts.map((account) => account.accountId);

  if (!uniqueBy(levelIds)) fail("levels.id 重复");
  if (!uniqueBy(categoryIds)) fail("categories.id 重复");
  if (!uniqueBy(accountIds)) fail("accounts.accountId 重复");
  if (!uniqueBy(snapshot.rules.map((rule) => rule.id))) fail("rules.id 重复");

  for (const level of snapshot.levels) {
    if (!isNonEmptyString(level.id)) fail("level.id 缺失");
    if (!isNonEmptyString(level.code)) fail(`level ${level.id} code 缺失`);
    if (!isNonEmptyString(level.name)) fail(`level ${level.id} name 缺失`);
    if (!Number.isInteger(level.rank)) fail(`level ${level.id} rank 必须是整数`);
  }

  for (const category of snapshot.categories) {
    if (!isNonEmptyString(category.id)) fail("category.id 缺失");
    if (!isNonEmptyString(category.name)) fail(`category ${category.id} name 缺失`);
  }

  const levelIdSet = new Set(levelIds);
  const categoryIdSet = new Set(categoryIds);
  const activeByLevel = new Map();

  for (const rule of snapshot.rules) {
    const label = `rule ${rule.id ?? "(missing id)"}`;
    if (!isUuid(rule.id)) fail(`${label} id 必须是 UUID`);
    if (!isUuid(rule.org_id)) fail(`${label} org_id 必须是 UUID`);
    if (!isUuid(rule.site_id)) fail(`${label} site_id 必须是 UUID`);
    if (!isIsoTimestamp(rule.created_at)) fail(`${label} created_at 非法`);
    if (!isIsoTimestamp(rule.updated_at)) fail(`${label} updated_at 非法`);
    if (!isNonEmptyString(rule.created_by)) fail(`${label} created_by 缺失`);
    if (!isNonEmptyString(rule.updated_by)) fail(`${label} updated_by 缺失`);
    if (rule.deleted_at !== null && !isIsoTimestamp(rule.deleted_at)) fail(`${label} deleted_at 非法`);
    if (!levelIdSet.has(rule.levelId)) fail(`${label} levelId 不在字典中`);
    if (!Number.isInteger(rule.doorsPerPeriod) || rule.doorsPerPeriod < 0 || rule.doorsPerPeriod > 50) {
      fail(`${label} doorsPerPeriod 必须是 0–50 的整数`);
    }
    if (!Array.isArray(rule.categoryIds) || rule.categoryIds.length === 0) {
      fail(`${label} categoryIds 至少 1 个`);
    } else {
      if (!uniqueBy(rule.categoryIds)) fail(`${label} categoryIds 重复`);
      for (const id of rule.categoryIds) {
        if (!categoryIdSet.has(id)) fail(`${label} categoryId ${id} 不在字典中`);
      }
    }
    if (!isValidCalendarDate(rule.effectiveDate)) fail(`${label} effectiveDate 非法`);
    if (rule.status !== "active" && rule.status !== "inactive" && rule.status !== "pending") fail(`${label} status 非法`);
    if (rule.deleted_at === null) {
      if (rule.status === "active") {
        const count = (activeByLevel.get(rule.levelId) ?? 0) + 1;
        activeByLevel.set(rule.levelId, count);
      }
      if (rule.status === "inactive") {
        if (!isIsoTimestamp(rule.disabledAt)) fail(`${label} 停用规则缺少 disabledAt`);
        if (!isNonEmptyString(rule.disabledBy)) fail(`${label} 停用规则缺少 disabledBy`);
      }
    }
  }

  for (const [levelId, count] of activeByLevel.entries()) {
    if (count > 1) fail(`等级 ${levelId} 存在 ${count} 条启用规则，最多 1 条`);
  }

  const summaries = snapshot.deductionSummary;
  if (!uniqueBy(summaries.map((item) => item.levelId))) fail("deductionSummary.levelId 重复");
  for (const summary of summaries) {
    if (!levelIdSet.has(summary.levelId)) fail(`deductionSummary 引用未知等级 ${summary.levelId}`);
    if (!Number.isInteger(summary.deductedDoors) || summary.deductedDoors < 0) {
      fail(`deductionSummary ${summary.levelId} deductedDoors 必须是非负整数`);
    }
    if (!isNonEmptyString(summary.periodLabel)) fail(`deductionSummary ${summary.levelId} periodLabel 缺失`);
    if (!isIsoTimestamp(summary.updatedAt)) fail(`deductionSummary ${summary.levelId} updatedAt 非法`);
  }
  for (const levelId of levelIds) {
    if (!summaries.some((item) => item.levelId === levelId)) {
      fail(`等级 ${levelId} 缺少 deductionSummary`);
    }
  }

  const forbiddenFields = ["price", "amount", "fee", "金额", "mobile", "email", "idCard"];
  const inspectForbidden = (value, trail) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => inspectForbidden(item, `${trail}[${index}]`));
      return;
    }
    if (!isPlainObject(value)) return;
    for (const [key, child] of Object.entries(value)) {
      if (forbiddenFields.includes(key)) fail(`${trail}.${key} 出现本单禁止的字段`);
      inspectForbidden(child, `${trail}.${key}`);
    }
  };
  inspectForbidden(snapshot, "snapshot");

  for (const account of snapshot.accounts) {
    if (!isNonEmptyString(account.accountId)) fail("account.accountId 缺失");
    if (!isNonEmptyString(account.name)) fail(`account ${account.accountId} name 缺失`);
    if (!Array.isArray(account.permissions)) fail(`account ${account.accountId} permissions 必须是数组`);
  }

  return { ok: errors.length === 0, errors };
}

/** 交付夹具契约：保证 AC 截图与状态覆盖在数据层成立。 */
export function validateDeliveryFixture(snapshot) {
  const errors = [];
  const { levels, accounts, rules } = snapshot;
  const configAccounts = accounts.filter((account) =>
    Array.isArray(account.permissions) && account.permissions.includes("academy.entitlement.config")
  );
  const viewOnlyAccounts = accounts.filter(
    (account) => !Array.isArray(account.permissions) || !account.permissions.includes("academy.entitlement.config")
  );
  // 相近权限（例如 academy.entitlement.config.read）必须存在但不得被当成配置权限。
  const nearMissAccounts = accounts.filter((account) => {
    const permissions = Array.isArray(account.permissions) ? account.permissions : [];
    return permissions.some(
      (permission) => permission.startsWith("academy.entitlement.config") && permission !== "academy.entitlement.config"
    );
  });
  for (const account of accounts) {
    const permissions = Array.isArray(account.permissions) ? account.permissions : [];
    if (permissions.some((permission) => permission.startsWith("academy.entitlement.config") && permission !== "academy.entitlement.config")) {
      if (permissions.includes("academy.entitlement.config")) {
        errors.push(`账号 ${account.accountId} 同时持有精确配置权限与相近权限，无法用于前缀回归`);
      }
    }
  }
  const liveRules = rules.filter((rule) => rule.deleted_at === null);
  const historyLevels = levels.filter(
    (level) => liveRules.filter((rule) => rule.levelId === level.id && rule.status === "inactive").length > 0
  );
  const emptyLevels = levels.filter(
    (level) => liveRules.filter((rule) => rule.levelId === level.id).length === 0
  );
  const activeWithoutHistory = levels.filter((level) => {
    const levelRules = liveRules.filter((rule) => rule.levelId === level.id);
    return (
      levelRules.some((rule) => rule.status === "active") &&
      levelRules.every((rule) => rule.status !== "inactive")
    );
  });

  if (levels.length < 3) errors.push("交付夹具至少需要 3 个会员等级");
  if (configAccounts.length < 2) errors.push("至少需要 2 个有配置权限的账号");
  if (viewOnlyAccounts.length < 1) errors.push("至少需要 1 个无配置权限的账号用于 403");
  if (nearMissAccounts.length < 1) errors.push("至少需要 1 个仅持有相近权限（config.read）的账号用于精确匹配回归");
  if (historyLevels.length < 2) errors.push("至少需要 2 个等级带历史规则（AC1）");
  if (emptyLevels.length < 1) errors.push("至少需要 1 个空状态等级");
  if (activeWithoutHistory.length < 1) errors.push("至少需要 1 个无历史状态的等级");
  if (snapshot.categories.length < 2) errors.push("至少需要 2 个课程类别");
  return { ok: errors.length === 0, errors };
}

export function verifyEvidenceEntries(entries, runStartedAtMs, options = {}) {
  const errors = [];
  const required = options.required ?? [];
  if (!Array.isArray(entries) || entries.length === 0) {
    return { ok: false, errors: ["evidence 列表为空"] };
  }
  for (const name of required) {
    if (!entries.some((entry) => entry.path.endsWith(name))) {
      errors.push(`缺少必需证据 ${name}`);
    }
  }
  const seenHashes = new Map();
  for (const entry of entries) {
    if (!isNonEmptyString(entry.path) || path.isAbsolute(entry.path)) {
      errors.push(`证据路径必须为相对路径：${String(entry.path)}`);
      continue;
    }
    const absolute = path.resolve(REPO_ROOT, entry.path);
    if (!absolute.startsWith(REPO_ROOT + path.sep)) {
      errors.push(`证据路径越界：${entry.path}`);
      continue;
    }
    if (!fs.existsSync(absolute)) {
      errors.push(`证据不存在：${entry.path}`);
      continue;
    }
    const stat = fs.statSync(absolute);
    if (!stat.isFile()) {
      errors.push(`证据不是文件：${entry.path}`);
      continue;
    }
    const bytes = fs.readFileSync(absolute);
    const digest = sha256Buffer(bytes);
    if (entry.sha256 !== digest) errors.push(`证据哈希不符：${entry.path}`);
    if (entry.bytes !== stat.size) errors.push(`证据大小不符：${entry.path}`);
    if (!Number.isFinite(entry.generatedAt) || entry.generatedAt < runStartedAtMs) {
      errors.push(`证据早于本次验收开始：${entry.path}`);
    }
    if (stat.mtimeMs < runStartedAtMs) errors.push(`证据 mtime 早于本次验收开始：${entry.path}`);
    if (seenHashes.has(digest)) {
      errors.push(`证据哈希重复：${entry.path} 与 ${seenHashes.get(digest)}`);
    } else {
      seenHashes.set(digest, entry.path);
    }
  }
  return { ok: errors.length === 0, errors };
}

const TEXT_EXTENSIONS = new Set([".md", ".ts", ".tsx", ".mjs", ".js", ".json", ".css", ".html", ".yml", ".yaml", ".txt", ".log", ".sha256"]);
const SKIP_DIRS = new Set(["node_modules", "dist", ".esbuild-tmp", ".git"]);

export function walkFiles(root, options = {}) {
  const skipDirs = new Set([...SKIP_DIRS, ...(options.skipDirs ?? [])]);
  const files = [];
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const absolute = path.join(dir, entry.name);
      const rel = path.relative(root, absolute).split(path.sep).join("/");
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        visit(absolute);
      } else if (entry.isFile()) {
        files.push(rel);
      }
    }
  };
  visit(root);
  return files.sort();
}

export function isTextFile(relPath) {
  if (["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "npm-shrinkwrap.json"].includes(path.basename(relPath))) {
    return false;
  }
  if (relPath.startsWith("artifacts/tmp")) return false;
  return TEXT_EXTENSIONS.has(path.extname(relPath).toLowerCase());
}

// 规则文本本身也会被扫描：敏感样本正则用片段拼接，确保扫描器源码里不出现字面量，
// 扫描逻辑保持不变（改一个真实输入仍会命中）。
const joinParts = (...parts) => parts.join("");

const CONTENT_RULES = [
  [
    "secrets",
    new RegExp(
      joinParts(
        "sk-",
        "[A-Za-z0-9_-]{20,}",
        "|ghp_",
        "[A-Za-z0-9]{20,}",
        "|AKIA[0-9A-Z]{16}",
        "|-----BEGIN [A-Z ]*PRIVATE KEY-----",
        "|Bearer\\s+[A-Za-z0-9._-]{12,}"
      )
    )
  ],
  ["手机号", new RegExp("(?<!\\d)1[3-9]\\d{9}(?!\\d)")],
  ["邮箱", new RegExp("[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}")],
  ["Windows 绝对路径", new RegExp(joinParts("[A-Za-z]:", "[\\\\/]"))],
  ["Unix 用户目录绝对路径", new RegExp(joinParts("\\/", "(Users|home)", "\\/", "[^/\\s]+"))],
  ["代码托管地址", new RegExp(joinParts("git", "hub", "\\.com|git", "lab", "\\.com|gitee\\.com"), "i")],
  [
    "平台或提交接口",
    new RegExp(joinParts("claw", "hunt", "|api\\/v1\\/prob", "lems", "|submission(s)?\\/", "|提交", "稿"), "i")
  ],
  ["客户名称占位", new RegExp(joinParts("客户", "名称\\s*[:：]", "|真实", "企业名称", "|某某", "集团"))]
];

const INVISIBLE_PATTERN = /[\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g;

/** 解码 \uXXXX、\xXX、HTML 实体并做 NFKC，先还原再扫描，防止转义绕过。 */
export function decodeTextForScan(text) {
  let decoded = String(text ?? "");
  decoded = decoded.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  decoded = decoded.replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  decoded = decoded.replace(/&#x([0-9a-fA-F]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
  decoded = decoded.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)));
  decoded = decoded.replace(/&(amp|lt|gt|quot|apos|nbsp);/gi, (_, name) => {
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }[name.toLowerCase()];
  });
  // NFKC 不剥离组合附加符号（如 U+034F），整类 Mn/Mc/Me 一并移除，防止把客户名/手机号拆开绕过。
  return decoded.normalize("NFKC").replace(/[\p{M}\p{Cf}]/gu, "").normalize("NFKC");
}

export function scanText(text) {
  const findings = [];
  const variants = [String(text ?? "")];
  const decoded = decodeTextForScan(text);
  variants.push(decoded, decoded.replace(INVISIBLE_PATTERN, ""));
  variants.push(decoded.replace(/\(at\)|\[at\]|\(at\)/gi, "@").replace(/\(dot\)|\[dot\]|\(dot\)|\[\.\]/gi, "."));
  for (const [label, pattern] of CONTENT_RULES) {
    for (const variant of variants) {
      const match = variant.match(pattern);
      if (match) {
        findings.push({ label, sample: match[0].slice(0, 40) });
        break;
      }
    }
  }
  return findings;
}

export function scanRepository(root = REPO_ROOT) {
  const findings = [];
  for (const rel of walkFiles(root)) {
    if (!isTextFile(rel)) continue;
    const text = fs.readFileSync(path.join(root, rel), "utf8");
    for (const finding of scanText(text)) {
      findings.push({ path: rel, ...finding });
    }
  }
  return findings;
}