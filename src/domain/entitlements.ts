import {
  CourseCategory,
  DeductionSummary,
  EntitlementRule,
  EntitlementSnapshot,
  LevelGroup,
  MembershipLevel,
  RuleDraft,
  RuleFormErrors,
  RuleFormInput,
  ValidationResult
} from "./types";

export const MIN_DOORS = 0;
export const MAX_DOORS = 50;
export const CONFIRM_TEXT =
  "启用后该等级原规则自动停用，已扣减的记录不受影响。";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function formatDateTime(iso: string, timeZone = "Asia/Shanghai"): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    hourCycle: "h23"
  });
  const parts = formatter.formatToParts(new Date(iso));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

export function todayInTimeZone(now: Date, timeZone = "Asia/Shanghai"): string {
  return formatDateTime(now.toISOString(), timeZone).slice(0, 10);
}

export function isValidCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function validateRuleForm(
  input: RuleFormInput,
  options: { today: string; levels: MembershipLevel[]; categories: CourseCategory[] }
): ValidationResult {
  const errors: RuleFormErrors = {};
  const level = options.levels.find((item) => item.id === input.levelId);
  if (!input.levelId) {
    errors.levelId = "请选择会员等级。";
  } else if (!level) {
    errors.levelId = "会员等级不在当前字典中，请刷新后重试。";
  }

  const doorsText = input.doorsRaw.trim();
  const doors = Number(doorsText);
  if (doorsText === "") {
    errors.doors = `请填写每期可用门数（${MIN_DOORS}–${MAX_DOORS}）。`;
  } else if (!/^\d+$/.test(doorsText) || !Number.isSafeInteger(doors)) {
    errors.doors = `每期可用门数需为 ${MIN_DOORS}–${MAX_DOORS} 的整数。`;
  } else if (doors < MIN_DOORS || doors > MAX_DOORS) {
    errors.doors = `每期可用门数需在 ${MIN_DOORS}–${MAX_DOORS} 之间。`;
  }

  const knownCategoryIds = new Set(options.categories.map((item) => item.id));
  const uniqueCategoryIds = Array.from(new Set(input.categoryIds));
  if (uniqueCategoryIds.length === 0) {
    errors.categories = "请至少选择 1 个可抵扣类别。";
  } else if (uniqueCategoryIds.some((id) => !knownCategoryIds.has(id))) {
    errors.categories = "所选类别不在当前字典中，请刷新后重试。";
  }

  if (!input.effectiveDate) {
    errors.effectiveDate = "请选择生效日期。";
  } else if (!isValidCalendarDate(input.effectiveDate)) {
    errors.effectiveDate = "生效日期格式应为 YYYY-MM-DD。";
  } else if (input.effectiveDate < options.today) {
    errors.effectiveDate = `生效日期不能早于今天（${options.today}）。`;
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    errors,
    draft: {
      levelId: input.levelId,
      doorsPerPeriod: doors,
      categoryIds: uniqueCategoryIds,
      effectiveDate: input.effectiveDate
    }
  };
}

export function rulesForLevel(rules: EntitlementRule[], levelId: string): EntitlementRule[] {
  return rules.filter((rule) => rule.levelId === levelId && rule.deleted_at === null);
}

export function activeRuleForLevel(rules: EntitlementRule[], levelId: string): EntitlementRule | null {
  return rulesForLevel(rules, levelId).find((rule) => rule.status === "active") ?? null;
}

export function historyForLevel(rules: EntitlementRule[], levelId: string): EntitlementRule[] {
  return rulesForLevel(rules, levelId)
    .filter((rule) => rule.status === "inactive")
    .sort((a, b) => {
      if (a.effectiveDate !== b.effectiveDate) return a.effectiveDate < b.effectiveDate ? 1 : -1;
      return a.updated_at < b.updated_at ? 1 : -1;
    });
}

/** 未来生效日期的规则：不影响当前规则，按生效日期升序展示。 */
export function pendingRulesForLevel(rules: EntitlementRule[], levelId: string): EntitlementRule[] {
  return rulesForLevel(rules, levelId)
    .filter((rule) => rule.status === "pending")
    .sort((a, b) => (a.effectiveDate < b.effectiveDate ? -1 : a.effectiveDate > b.effectiveDate ? 1 : 0));
}

export function groupRulesByLevel(snapshot: EntitlementSnapshot): LevelGroup[] {
  const categoryName = new Map(snapshot.categories.map((item) => [item.id, item.name]));
  return [...snapshot.levels]
    .sort((a, b) => a.rank - b.rank)
    .map((level) => {
      const activeRule = activeRuleForLevel(snapshot.rules, level.id);
      return {
        level,
        activeRule,
        pendingRules: pendingRulesForLevel(snapshot.rules, level.id),
        historyRules: historyForLevel(snapshot.rules, level.id),
        categoryNames: (activeRule?.categoryIds ?? [])
          .map((id) => categoryName.get(id))
          .filter((name): name is string => Boolean(name)),
        deduction: snapshot.deductionSummary.find((item) => item.levelId === level.id) ?? null
      };
    });
}

export function summarizeSnapshot(snapshot: EntitlementSnapshot): {
  levelCount: number;
  activeCount: number;
  historyCount: number;
  emptyLevelCount: number;
} {
  const activeCount = snapshot.rules.filter((rule) => rule.status === "active" && rule.deleted_at === null).length;
  const historyCount = snapshot.rules.filter((rule) => rule.status === "inactive" && rule.deleted_at === null).length;
  const emptyLevelCount = snapshot.levels.filter((level) => activeRuleForLevel(snapshot.rules, level.id) === null).length;
  return { levelCount: snapshot.levels.length, activeCount, historyCount, emptyLevelCount };
}

export interface ActivationInput {
  draft: RuleDraft;
  actor: string;
  now: Date;
  ruleId: string;
}

export function createActivatedSnapshot(
  snapshot: EntitlementSnapshot,
  input: ActivationInput
): EntitlementSnapshot {
  const nowIso = new Date(input.now.getTime()).toISOString();
  const today = todayInTimeZone(input.now, snapshot.timezone);
  // 生效日期在未来：只登记待生效规则，不提前停用当前规则（避免生效日前按新门数扣减）。
  const deferred = input.draft.effectiveDate > today;
  const rules = snapshot.rules.map((rule) => {
    if (deferred) return rule;
    if (rule.levelId !== input.draft.levelId || rule.status !== "active") return rule;
    return {
      ...rule,
      status: "inactive" as const,
      disabledAt: nowIso,
      disabledBy: input.actor,
      updated_at: nowIso,
      updated_by: input.actor
    };
  });
  const newRule: EntitlementRule = {
    id: input.ruleId,
    org_id: snapshot.org_id,
    site_id: snapshot.site_id,
    levelId: input.draft.levelId,
    doorsPerPeriod: input.draft.doorsPerPeriod,
    categoryIds: [...input.draft.categoryIds],
    effectiveDate: input.draft.effectiveDate,
    status: deferred ? "pending" : "active",
    created_at: nowIso,
    created_by: input.actor,
    updated_at: nowIso,
    updated_by: input.actor,
    deleted_at: null,
    disabledAt: null,
    disabledBy: null
  };
  return { ...snapshot, rules: [...rules, newRule] };
}

export function deductionForLevel(snapshot: EntitlementSnapshot, levelId: string): DeductionSummary | null {
  return snapshot.deductionSummary.find((item) => item.levelId === levelId) ?? null;
}
