import { describe, expect, it } from "vitest";
import seed from "../../mock/entitlements.json";
import { canConfigureEntitlements, hasPermission } from "./permissions";
import { Account, EntitlementSnapshot, ENTITLEMENT_CONFIG_PERMISSION } from "./types";

const accounts = (seed as EntitlementSnapshot).accounts;
const byId = (id: string): Account => accounts.find((account) => account.accountId === id)!;

describe("权限矩阵", () => {
  it("学院管理员与教务管理员拥有 academy.entitlement.config", () => {
    expect(canConfigureEntitlements(byId("acc-lin"))).toBe(true);
    expect(canConfigureEntitlements(byId("acc-gu"))).toBe(true);
  });

  it("运营专员与数据审计员只有 view，不能配置", () => {
    expect(hasPermission(byId("acc-zhou"), "academy.entitlement.view")).toBe(true);
    expect(canConfigureEntitlements(byId("acc-zhou"))).toBe(false);
    expect(canConfigureEntitlements(byId("acc-shen"))).toBe(false);
  });

  it("权限判定为精确匹配，不接受前缀或近似权限", () => {
    const nearMiss: Account = {
      ...byId("acc-zhou"),
      permissions: ["academy.entitlement.config.read", "academy.entitlement.view"]
    };
    expect(canConfigureEntitlements(nearMiss)).toBe(false);
    expect(hasPermission(nearMiss, ENTITLEMENT_CONFIG_PERMISSION)).toBe(false);
    expect(canConfigureEntitlements(null)).toBe(false);
  });

  it("mock 中相近权限账号只能看到 403，不会被提升为配置权限", () => {
    const near = byId("acc-near");
    expect(near.permissions).toContain("academy.entitlement.config.read");
    expect(canConfigureEntitlements(near)).toBe(false);
  });

  it("mock 数据中至少保留 1 个无权限账号用于 403 验收", () => {
    expect(accounts.filter((account) => !canConfigureEntitlements(account)).length).toBeGreaterThanOrEqual(1);
    expect(accounts.filter((account) => canConfigureEntitlements(account)).length).toBeGreaterThanOrEqual(2);
  });
});