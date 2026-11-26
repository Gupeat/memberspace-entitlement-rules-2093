import { beforeEach, describe, expect, it } from "vitest";
import {
  MockApiError,
  createEntitlement,
  getMockWriteCount,
  loadEntitlementSnapshot,
  resetMockApi
} from "./mockApi";
import { activeRuleForLevel, historyForLevel, todayInTimeZone } from "../domain/entitlements";
import { RuleDraft } from "../domain/types";

const draft: RuleDraft = {
  levelId: "lvl-professional",
  doorsPerPeriod: 30,
  categoryIds: ["cat-seminar", "cat-workshop"],
  effectiveDate: todayInTimeZone(new Date())
};

describe("mock API", () => {
  beforeEach(() => resetMockApi());

  it("有权限账号可写入，旧规则停用且计数 +1", async () => {
    const before = await loadEntitlementSnapshot();
    const response = await createEntitlement({ actorAccountId: "acc-lin", draft });
    expect(getMockWriteCount("entitlement:create")).toBe(1);
    expect(response.ruleId).toMatch(/^bbbbbbbb-0000-4000-8000-\d{12}$/);
    expect(activeRuleForLevel(response.snapshot.rules, "lvl-professional")?.doorsPerPeriod).toBe(30);
    expect(historyForLevel(response.snapshot.rules, "lvl-professional")).toHaveLength(
      historyForLevel(before.rules, "lvl-professional").length + 1
    );
    expect(response.snapshot.deductionSummary).toEqual(before.deductionSummary);
  });

  it("无配置权限账号被拒绝且不产生写请求", async () => {
    await expect(
      createEntitlement({ actorAccountId: "acc-zhou", draft })
    ).rejects.toBeInstanceOf(MockApiError);
    await expect(
      createEntitlement({ actorAccountId: "acc-zhou", draft })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(getMockWriteCount("entitlement:create")).toBe(0);
  });

  it("越界门数 51 与过去日期在 API 层再次被拒绝，且不产生写请求", async () => {
    await expect(
      createEntitlement({
        actorAccountId: "acc-lin",
        draft: { ...draft, doorsPerPeriod: 51 }
      })
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      createEntitlement({
        actorAccountId: "acc-lin",
        draft: { ...draft, effectiveDate: "2026-11-24" }
      })
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(getMockWriteCount("entitlement:create")).toBe(0);
  });

  it("未知等级与空类别在 API 层被拒绝", async () => {
    await expect(
      createEntitlement({
        actorAccountId: "acc-lin",
        draft: { ...draft, levelId: "lvl-unknown" }
      })
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      createEntitlement({
        actorAccountId: "acc-lin",
        draft: { ...draft, categoryIds: [] }
      })
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(getMockWriteCount("entitlement:create")).toBe(0);
  });
});
