export const ENTITLEMENT_CONFIG_PERMISSION = "academy.entitlement.config";
export const ENTITLEMENT_VIEW_PERMISSION = "academy.entitlement.view";

export type RuleStatus = "active" | "inactive" | "pending";

export interface Account {
  accountId: string;
  name: string;
  role: string;
  siteScope: string;
  permissions: string[];
}

export interface MembershipLevel {
  id: string;
  code: string;
  name: string;
  rank: number;
}

export interface CourseCategory {
  id: string;
  name: string;
  description: string;
}

/** 业务表公共字段：id(UUID) / org_id / site_id / created_at / created_by / updated_at / deleted_at */
export interface EntitlementRule {
  id: string;
  org_id: string;
  site_id: string;
  levelId: string;
  doorsPerPeriod: number;
  categoryIds: string[];
  effectiveDate: string;
  status: RuleStatus;
  created_at: string;
  created_by: string;
  updated_at: string;
  updated_by: string;
  deleted_at: string | null;
  disabledAt: string | null;
  disabledBy: string | null;
}

export interface DeductionSummary {
  levelId: string;
  periodLabel: string;
  deductedDoors: number;
  updatedAt: string;
}

export interface EntitlementSnapshot {
  generatedAt: string;
  org_id: string;
  site_id: string;
  timezone: string;
  levels: MembershipLevel[];
  categories: CourseCategory[];
  accounts: Account[];
  rules: EntitlementRule[];
  deductionSummary: DeductionSummary[];
}

export interface RuleFormInput {
  levelId: string;
  doorsRaw: string;
  categoryIds: string[];
  effectiveDate: string;
}

export interface RuleDraft {
  levelId: string;
  doorsPerPeriod: number;
  categoryIds: string[];
  effectiveDate: string;
}

export interface RuleFormErrors {
  levelId?: string;
  doors?: string;
  categories?: string;
  effectiveDate?: string;
}

export interface ValidationResult {
  ok: boolean;
  errors: RuleFormErrors;
  draft?: RuleDraft;
}

export interface LevelGroup {
  level: MembershipLevel;
  activeRule: EntitlementRule | null;
  pendingRules: EntitlementRule[];
  historyRules: EntitlementRule[];
  categoryNames: string[];
  deduction: DeductionSummary | null;
}
