import { Account, ENTITLEMENT_CONFIG_PERMISSION } from "./types";

export function hasPermission(account: Account | null | undefined, permission: string): boolean {
  if (!account) return false;
  return account.permissions.includes(permission);
}

/** 菜单与路由守卫共用同一个判定；只有配置权限可进入规则配置页。 */
export function canConfigureEntitlements(account: Account | null | undefined): boolean {
  return hasPermission(account, ENTITLEMENT_CONFIG_PERMISSION);
}
