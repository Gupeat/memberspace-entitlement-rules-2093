import { describe, expect, it } from "vitest";
import seed from "../../mock/entitlements.json";
import {
  CONFIRM_TEXT,
  MAX_DOORS,
  MIN_DOORS,
  activeRuleForLevel,
  createActivatedSnapshot,
  formatDateTime,
  groupRulesByLevel,
  historyForLevel,
  summarizeSnapshot,
  todayInTimeZone,
  validateRuleForm
} from "./entitlements";
import { EntitlementSnapshot, RuleDraft } from "./types";

const snapshot = seed as EntitlementSnapshot;
const TODAY = "2026-11-25";
const baseInput = {
  levelId: "lvl-standard",
  doorsRaw: "12",
  categoryIds: ["cat-seminar"],
  effectiveDate: "2026-12-01"
};
const options = { today: TODAY, levels: snapshot.levels, categories: snapshot.categories };

describe("门数边界 0 / 50 / 51", () => {
  it("接受 0 与 50 两个闭区间边界", () => {
    expect(validateRuleForm({ ...baseInput, doorsRaw: "0" }, options).ok).toBe(true);
    expect(validateRuleForm({ ...baseInput, doorsRaw: "50" }, options).ok).toBe(true);
    expect(MIN_DOORS).toBe(0);
    expect(MAX_DOORS).toBe(50);
  });

  it("拒绝 51、负数、小数与空值，并给出 0–50 范围提示", () => {
    for (const doorsRaw of ["51", "-1", "1.5", ""]) {
      const result = validateRuleForm({ ...baseInput, doorsRaw }, options);
      expect(result.ok).toBe(false);
      expect(result.draft).toBeUndefined();
      expect(result.errors.doors).toBeTruthy();
      expect(result.errors.doors).toContain("0–50");
    }
  });
});

describe("类别至少 1 个", () => {
  it("空类别被拒绝", () => {
    const result = validateRuleForm({ ...baseInput, categoryIds: [] }, options);
    expect(result.ok).toBe(false);
    expect(result.errors.categories).toContain("至少选择 1 个");
  });

  it("单个与多个合法类别均接受，未知类别被拒绝", () => {
    expect(validateRuleForm({ ...baseInput, categoryIds: ["cat-board"] }, options).ok).toBe(true);
    expect(
      validateRuleForm({ ...baseInput, categoryIds: ["cat-board", "cat-policy"] }, options).ok
    ).toBe(true);
    const unknown = validateRuleForm({ ...baseInput, categoryIds: ["cat-unknown"] }, options);
    expect(unknown.ok).toBe(false);
    expect(unknown.errors.categories).toContain("不在当前字典");
  });
});

describe("生效日期不早于今天", () => {
  it("今天与未来日期通过", () => {
    expect(validateRuleForm({ ...baseInput, effectiveDate: TODAY }, options).ok).toBe(true);
    expect(validateRuleForm({ ...baseInput, effectiveDate: "2026-12-31" }, options).ok).toBe(true);
  });

  it("过去日期、非法日历日期与空值被拒绝", () => {
    for (const effectiveDate of ["2026-11-24", "2026-02-30", ""]) {
      const result = validateRuleForm({ ...baseInput, effectiveDate }, options);
      expect(result.ok).toBe(false);
      expect(result.errors.effectiveDate).toBeTruthy();
    }
    expect(
      validateRuleForm({ ...baseInput, effectiveDate: "2026-11-24" }, options).errors.effectiveDate
    ).toContain("不能早于今天");
  });
});

describe("等级与确认文案", () => {
  it("未知等级被拒绝并提示刷新", () => {
    const result = validateRuleForm({ ...baseInput, levelId: "lvl-unknown" }, options);
    expect(result.ok).toBe(false);
    expect(result.errors.levelId).toContain("不在当前字典");
  });

  it("确认文案包含指定原句", () => {
    expect(CONFIRM_TEXT).toContain("启用后该等级原规则自动停用，已扣减的记录不受影响");
  });
});

describe("等级分组与历史", () => {
  it("分组数量来自数据源，等级按 rank 排序", () => {
    const groups = groupRulesByLevel(snapshot);
    expect(groups.map((group) => group.level.code)).toEqual([
      "standard",
      "professional",
      "enterprise",
      "strategic"
    ]);
    expect(groups).toHaveLength(snapshot.levels.length);
  });

  it("每等级最多 1 条启用规则；标准与专业各有历史；企业无历史；伙伴为空", () => {
    const groups = groupRulesByLevel(snapshot);
    for (const group of groups) {
      expect(group.historyRules.every((rule) => rule.status === "inactive")).toBe(true);
    }
    expect(groups.find((group) => group.level.code === "standard")?.historyRules).toHaveLength(2);
    expect(groups.find((group) => group.level.code === "professional")?.historyRules).toHaveLength(1);
    expect(groups.find((group) => group.level.code === "enterprise")?.historyRules).toHaveLength(0);
    expect(groups.find((group) => group.level.code === "strategic")?.activeRule).toBeNull();
    expect(groups.find((group) => group.level.code === "strategic")?.historyRules).toHaveLength(0);
  });

  it("历史按生效日期倒序", () => {
    const history = historyForLevel(snapshot.rules, "lvl-standard");
    expect(history.map((rule) => rule.effectiveDate)).toEqual(["2026-07-01", "2026-04-01"]);
  });

  it("汇总统计由规则实时计算", () => {
    const stats = summarizeSnapshot(snapshot);
    expect(stats.levelCount).toBe(snapshot.levels.length);
    expect(stats.activeCount).toBe(3);
    expect(stats.historyCount).toBe(3);
    expect(stats.emptyLevelCount).toBe(1);
  });
});

describe("启用新规则", () => {
  const draft: RuleDraft = {
    levelId: "lvl-standard",
    doorsPerPeriod: 20,
    categoryIds: ["cat-seminar", "cat-policy"],
    effectiveDate: TODAY
  };

  it("旧规则停用进历史，新规则成为唯一启用规则", () => {
    const now = new Date("2026-11-25T10:00:00+08:00");
    const next = createActivatedSnapshot(snapshot, {
      draft,
      actor: "林知夏",
      now,
      ruleId: "cccccccc-0000-4000-8000-000000000001"
    });
    const active = activeRuleForLevel(next.rules, "lvl-standard");
    expect(active?.doorsPerPeriod).toBe(20);
    expect(active?.updated_by).toBe("林知夏");
    const history = historyForLevel(next.rules, "lvl-standard");
    expect(history).toHaveLength(3);
    expect(history[0].disabledBy).toBe("林知夏");
    expect(next.rules.filter((rule) => rule.levelId === "lvl-standard" && rule.status === "active")).toHaveLength(1);
  });

  it("已扣减记录不因启用新规则而变化", () => {
    const next = createActivatedSnapshot(snapshot, {
      draft,
      actor: "顾砚秋",
      now: new Date("2026-11-25T10:00:00+08:00"),
      ruleId: "cccccccc-0000-4000-8000-000000000002"
    });
    expect(next.deductionSummary).toEqual(snapshot.deductionSummary);
  });

  it("未来生效日期只登记待生效，当前规则与历史保持不变", () => {
    const next = createActivatedSnapshot(snapshot, {
      draft: { ...draft, effectiveDate: "2027-03-01" },
      actor: "林知夏",
      now: new Date("2026-11-25T10:00:00+08:00"),
      ruleId: "cccccccc-0000-4000-8000-000000000003"
    });
    const active = activeRuleForLevel(next.rules, "lvl-standard");
    expect(active?.doorsPerPeriod).toBe(12);
    expect(active?.status).toBe("active");
    expect(historyForLevel(next.rules, "lvl-standard")).toHaveLength(2);
    const group = groupRulesByLevel(next).find((item) => item.level.id === "lvl-standard");
    expect(group?.pendingRules).toHaveLength(1);
    expect(group?.pendingRules[0].doorsPerPeriod).toBe(20);
    expect(group?.pendingRules[0].effectiveDate).toBe("2027-03-01");
    expect(next.rules.filter((rule) => rule.status === "pending")).toHaveLength(1);
  });

  it("时间格式按 Asia/Shanghai 输出到分钟", () => {
    expect(formatDateTime("2026-10-28T15:40:00+08:00")).toBe("2026-10-28 15:40");
    expect(formatDateTime("2026-10-28T07:40:00Z")).toBe("2026-10-28 15:40");
    expect(todayInTimeZone(new Date("2026-11-25T10:00:00+08:00"))).toBe("2026-11-25");
  });
});
