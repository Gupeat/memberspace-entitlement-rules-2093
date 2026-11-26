import fs from "node:fs";
import path from "node:path";
import {
  REPO_ROOT,
  validateDeliveryFixture,
  validateSnapshot
} from "./acceptance-lib.mjs";

const dataPath = path.join(REPO_ROOT, "mock", "entitlements.json");
if (!fs.existsSync(dataPath)) {
  console.error(`FAIL 缺少数据源 mock/entitlements.json`);
  process.exit(1);
}
const snapshot = JSON.parse(fs.readFileSync(dataPath, "utf8"));
const structure = validateSnapshot(snapshot);
const fixture = validateDeliveryFixture(snapshot);
const errors = [...structure.errors, ...fixture.errors];
if (errors.length > 0) {
  console.error("FAIL 独立数据校验未通过：");
  for (const error of errors) console.error(` - ${error}`);
  process.exit(1);
}

const liveRules = snapshot.rules.filter((rule) => rule.deleted_at === null);
const rows = [...snapshot.levels]
  .sort((a, b) => a.rank - b.rank)
  .map((level) => {
    const rules = liveRules.filter((rule) => rule.levelId === level.id);
    const active = rules.find((rule) => rule.status === "active") ?? null;
    const history = rules.filter((rule) => rule.status === "inactive");
    const summary = snapshot.deductionSummary.find((item) => item.levelId === level.id) ?? null;
    return {
      level: level.name,
      activeDoors: active ? active.doorsPerPeriod : "—",
      categories: active ? active.categoryIds.length : 0,
      effectiveDate: active ? active.effectiveDate : "—",
      history: history.length,
      deducted: summary ? summary.deductedDoors : "—"
    };
  });

console.log("独立数据源：mock/entitlements.json");
console.table(rows);
console.log(
  `统计：等级 ${snapshot.levels.length} · 启用规则 ${liveRules.filter((rule) => rule.status === "active").length} · 历史规则 ${liveRules.filter((rule) => rule.status === "inactive").length} · 账号 ${snapshot.accounts.length}`
);
console.log(`权限账号：配置 ${snapshot.accounts.filter((a) => a.permissions.includes("academy.entitlement.config")).length} · 仅查看/无权限 ${snapshot.accounts.filter((a) => !a.permissions.includes("academy.entitlement.config")).length}`);
console.log("RESULT: PASS 数据校验与交付夹具契约均通过（由独立脚本从 JSON 重算，不读取页面）。");
