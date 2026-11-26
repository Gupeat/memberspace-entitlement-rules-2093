import fs from "node:fs";
import path from "node:path";
import {
  REPO_ROOT,
  isTextFile,
  scanText,
  sha256Buffer,
  sha256File,
  validateDeliveryFixture,
  validateSnapshot,
  verifyEvidenceEntries
} from "./acceptance-lib.mjs";

let failures = 0;
let checks = 0;

function record(ok, label, detail = "") {
  checks += 1;
  if (ok) {
    console.log(`PASS 反例被拒绝：${label}${detail ? `（${detail}）` : ""}`);
  } else {
    failures += 1;
    console.error(`FAIL 反例未被拒绝：${label}`);
  }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

const snapshot = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "mock", "entitlements.json"), "utf8"));
const baseline = validateSnapshot(snapshot);
if (!baseline.ok) {
  console.error("FAIL 基线数据本身未通过，无法进行反例校验");
  process.exit(1);
}
const fixtureBaseline = validateDeliveryFixture(snapshot);
if (!fixtureBaseline.ok) {
  console.error("FAIL 基线夹具契约未通过，无法进行反例校验");
  process.exit(1);
}

function expectSnapshotRejected(label, mutate) {
  const copy = clone(snapshot);
  mutate(copy);
  const structure = validateSnapshot(copy);
  const fixture = validateDeliveryFixture(copy);
  const errors = [...structure.errors, ...fixture.errors];
  record(errors.length > 0, label, errors[0] ?? "没有错误信息");
}

const activeRule = snapshot.rules.find((rule) => rule.status === "active");
const levelWithSummary = snapshot.levels[0].id;

expectSnapshotRejected("门数 51 超出 0–50", (data) => {
  data.rules[0].doorsPerPeriod = 51;
});
expectSnapshotRejected("门数 -1 超出下界", (data) => {
  data.rules[0].doorsPerPeriod = -1;
});
expectSnapshotRejected("类别数组为空", (data) => {
  data.rules[0].categoryIds = [];
});
expectSnapshotRejected("类别引用不存在字典", (data) => {
  data.rules[0].categoryIds = ["cat-unknown"];
});
expectSnapshotRejected("同一等级出现两条启用规则", (data) => {
  const duplicate = clone(activeRule);
  duplicate.id = "dddddddd-0000-4000-8000-000000000001";
  data.rules.push(duplicate);
});
expectSnapshotRejected("规则缺少 updated_by（修改人不可追溯）", (data) => {
  delete data.rules[0].updated_by;
});
expectSnapshotRejected("规则 id 不是 UUID", (data) => {
  data.rules[0].id = "rule-1";
});
expectSnapshotRejected("生效日期为不存在的日历日", (data) => {
  data.rules[0].effectiveDate = "2026-02-30";
});
expectSnapshotRejected("出现金额字段（本单约定金额用分且本单无金额）", (data) => {
  data.rules[0].price = 100;
});
expectSnapshotRejected("扣减汇总缺少某等级", (data) => {
  data.deductionSummary = data.deductionSummary.filter((item) => item.levelId !== levelWithSummary);
});
expectSnapshotRejected("没有无权限账号（403 场景失效）", (data) => {
  for (const account of data.accounts) {
    if (!account.permissions.includes("academy.entitlement.config")) {
      account.permissions.push("academy.entitlement.config");
    }
  }
});
expectSnapshotRejected("删除仅持有相近权限的账号（精确匹配回归失效）", (data) => {
  data.accounts = data.accounts.filter(
    (account) => !account.permissions.some((permission) => permission === "academy.entitlement.config.read")
  );
});

const weakFixture = clone(snapshot);
weakFixture.levels = weakFixture.levels.slice(0, 2);
weakFixture.rules = weakFixture.rules.filter((rule) =>
  weakFixture.levels.some((level) => level.id === rule.levelId)
);
weakFixture.deductionSummary = weakFixture.deductionSummary.filter((item) =>
  weakFixture.levels.some((level) => level.id === item.levelId)
);
record(!validateDeliveryFixture(weakFixture).ok, "等级不足 3 个导致 AC1 不成立");

// 反例样本在运行时拼接，避免扫描器源码自身留下字面量；扫描逻辑仍对完整样本生效。
const sample = (...parts) => parts.join("");
const badSamples = [
  ["密钥", sample("const token = '", "sk-", "live-", "abcdefghijklmnopqrst", "uvwx", "';")],
  ["手机号", sample("联系人电话 ", "138", "0000", "1234")],
  ["邮箱", sample("请发送至 ", "ops", "@", "example", ".com")],
  ["Windows 绝对路径", sample("输出目录 ", "C:", "\\", "Users", "\\", "someone", "\\", "repo")],
  ["Unix 用户目录", sample("日志位于 ", "/Users", "/", "someone", "/project/logs")],
  ["代码托管地址", sample("发布到 ht", "tps", ":", "//", "git", "hub.com", "/example/repo")],
  ["平台接口", sample("POST /api/v1/", "prob", "lems/2093/submissions")],
  ["客户名称", sample("客户", "名称：", "星河", "产业", "集团")],
  ["转义客户名称", sample("客户", "名称：", "\\u661f\\u6cb3\\u4ea7\\u4e1a\\u96c6\\u56e2")],
  ["HTML 实体手机号", sample("&#49;&#51;&#56;", "0000", "1234")],
  ["正斜杠盘符路径", sample("C:", "/Users", "/someone/repo")],
  ["组合附加符拆分的客户名称", sample("客户", "名称", "\u034F", "：", "杭州", "云帆数据")],
  ["日志中的手机号", sample("artifacts/logs/data.log: 联系人 ", "138", "0000", "1234")]
];
for (const [label, sample] of badSamples) {
  const findings = scanText(sample);
  record(findings.length > 0, `内容扫描命中${label}`, findings[0]?.label ?? "无命中");
}
record(scanText("会籍权益规则 mock 数据，仅使用虚构账号。").length === 0, "正常文本不会被误报");
record(isTextFile("artifacts/logs/data.log") === true, "验收日志纳入文本扫描");

const tmpRoot = path.join(REPO_ROOT, "artifacts", "tmp-negative");
const evidenceFile = path.join(tmpRoot, "evidence", "sample.png");
fs.mkdirSync(path.dirname(evidenceFile), { recursive: true });
fs.writeFileSync(evidenceFile, Buffer.from("fake-png-bytes-for-negative-check", "utf8"));
const relative = "artifacts/tmp-negative/evidence/sample.png";
const stat = fs.statSync(evidenceFile);
const validEntry = {
  path: relative,
  sha256: sha256File(evidenceFile),
  bytes: stat.size,
  generatedAt: stat.mtimeMs
};
record(
  verifyEvidenceEntries([validEntry], stat.mtimeMs - 1000).ok,
  "正例：合法的证据哈希/大小/时间通过"
);

fs.appendFileSync(evidenceFile, "-tampered");
record(
  !verifyEvidenceEntries([validEntry], stat.mtimeMs - 1000).ok,
  "证据字节被篡改后哈希校验失败"
);
record(
  !verifyEvidenceEntries([{ ...validEntry, sha256: sha256Buffer(Buffer.from("other")) }], stat.mtimeMs - 1000).ok,
  "证据哈希被替换后校验失败"
);
record(
  !verifyEvidenceEntries([validEntry], stat.mtimeMs + 60_000).ok,
  "证据早于本次验收开始时判定为 stale"
);
record(
  !verifyEvidenceEntries([validEntry, { ...validEntry }], stat.mtimeMs - 1000).ok,
  "同一份证据重复计入时哈希互异校验失败"
);
record(
  !verifyEvidenceEntries([{ ...validEntry, path: "artifacts/tmp-negative/evidence/missing.png" }], stat.mtimeMs - 1000).ok,
  "证据文件缺失时校验失败"
);
record(
  !verifyEvidenceEntries(
    [{ ...validEntry, path: sample("C:", "\\", "Users", "\\", "someone", "\\", "shot.png") }],
    stat.mtimeMs - 1000
  ).ok,
  "绝对路径证据被拒绝"
);

const required = ["sample.png"];
const settledStat = fs.statSync(evidenceFile);
const settledEntry = {
  path: relative,
  sha256: sha256File(evidenceFile),
  bytes: settledStat.size,
  generatedAt: settledStat.mtimeMs
};
record(
  verifyEvidenceEntries([settledEntry], settledStat.mtimeMs - 1000, { required }).ok,
  "正例：合法且证据清单齐全时通过"
);
record(
  !verifyEvidenceEntries([validEntry], stat.mtimeMs - 1000, { required: ["missing.png"] }).ok,
  "缺少必需证据时校验失败"
);

fs.rmSync(tmpRoot, { recursive: true, force: true });

if (failures > 0) {
  console.error(`\nFAIL negative-checks：${checks} 项中有 ${failures} 项未按预期拒绝。`);
  process.exit(1);
}
console.log(`\nRESULT: PASS negative-checks 共 ${checks} 项；所有坏数据、敏感文本与被篡改证据均被独立校验器拒绝，且合法基线通过。`);