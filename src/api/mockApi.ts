import seed from "../../mock/entitlements.json";
import {
  createActivatedSnapshot,
  isValidCalendarDate,
  MAX_DOORS,
  MIN_DOORS,
  todayInTimeZone
} from "../domain/entitlements";
import { canConfigureEntitlements } from "../domain/permissions";
import { Account, EntitlementSnapshot, RuleDraft } from "../domain/types";

export class MockApiError extends Error {
  code: "FORBIDDEN" | "VALIDATION" | "CONFLICT";
  constructor(code: "FORBIDDEN" | "VALIDATION" | "CONFLICT", message: string) {
    super(message);
    this.name = "MockApiError";
    this.code = code;
  }
}

export interface EntitlementCreateRequest {
  actorAccountId: string;
  draft: RuleDraft;
}

export interface EntitlementCreateResponse {
  ruleId: string;
  snapshot: EntitlementSnapshot;
}

type CounterKey = "entitlement:create";

let snapshot: EntitlementSnapshot = clone(seed as EntitlementSnapshot);
let idSequence = 0;
const counters: Record<CounterKey, number> = { "entitlement:create": 0 };
const requestLog: { endpoint: string; actorAccountId: string; at: string }[] = [];

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function nextRuleId(): string {
  idSequence += 1;
  return `bbbbbbbb-0000-4000-8000-${String(idSequence).padStart(12, "0")}`;
}

function findAccount(accountId: string): Account | null {
  return snapshot.accounts.find((account) => account.accountId === accountId) ?? null;
}

/** 权限判定复用 domain 函数，mock 层不是第二套规则。 */
export async function loadEntitlementSnapshot(): Promise<EntitlementSnapshot> {
  return clone(snapshot);
}

export async function createEntitlement(
  request: EntitlementCreateRequest
): Promise<EntitlementCreateResponse> {
  const actor = findAccount(request.actorAccountId);
  if (!actor || !canConfigureEntitlements(actor)) {
    throw new MockApiError("FORBIDDEN", "当前账号无会籍权益配置权限。");
  }
  const draft = request.draft;
  const level = snapshot.levels.find((item) => item.id === draft.levelId);
  if (!level) {
    throw new MockApiError("VALIDATION", "会员等级不存在。");
  }
  if (!Number.isSafeInteger(draft.doorsPerPeriod) || draft.doorsPerPeriod < MIN_DOORS || draft.doorsPerPeriod > MAX_DOORS) {
    throw new MockApiError("VALIDATION", `每期可用门数需在 ${MIN_DOORS}–${MAX_DOORS} 之间。`);
  }
  const knownCategoryIds = new Set(snapshot.categories.map((item) => item.id));
  if (draft.categoryIds.length === 0 || draft.categoryIds.some((id) => !knownCategoryIds.has(id))) {
    throw new MockApiError("VALIDATION", "可抵扣类别无效，请至少选择 1 个有效类别。");
  }
  if (!isValidCalendarDate(draft.effectiveDate)) {
    throw new MockApiError("VALIDATION", "生效日期格式应为 YYYY-MM-DD。");
  }
  const today = todayInTimeZone(new Date(), snapshot.timezone);
  if (draft.effectiveDate < today) {
    throw new MockApiError("VALIDATION", `生效日期不能早于今天（${today}）。`);
  }

  counters["entitlement:create"] += 1;
  requestLog.push({
    endpoint: "POST /academy/settings/entitlements/rules",
    actorAccountId: actor.accountId,
    at: new Date().toISOString()
  });
  const ruleId = nextRuleId();
  snapshot = createActivatedSnapshot(snapshot, {
    draft: { ...draft, categoryIds: Array.from(new Set(draft.categoryIds)) },
    actor: actor.name,
    now: new Date(),
    ruleId
  });
  return { ruleId, snapshot: clone(snapshot) };
}

export function getMockWriteCount(key: CounterKey): number {
  return counters[key];
}

export function getMockRequestLog(): { endpoint: string; actorAccountId: string; at: string }[] {
  return clone(requestLog);
}

/** 测试专用：恢复种子数据与计数器。 */
export function resetMockApi(): void {
  snapshot = clone(seed as EntitlementSnapshot);
  idSequence = 0;
  counters["entitlement:create"] = 0;
  requestLog.length = 0;
}
