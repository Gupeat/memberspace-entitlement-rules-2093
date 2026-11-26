import { FormEvent, useEffect, useMemo, useState } from "react";
import { Button, Dialog, Tag } from "tdesign-react";
import {
  CONFIRM_TEXT,
  MAX_DOORS,
  MIN_DOORS,
  formatDateTime,
  groupRulesByLevel,
  summarizeSnapshot,
  todayInTimeZone,
  validateRuleForm
} from "../domain/entitlements";
import { Account, EntitlementSnapshot, LevelGroup, RuleDraft, RuleFormErrors } from "../domain/types";
import {
  MockApiError,
  createEntitlement,
  getMockWriteCount,
  loadEntitlementSnapshot
} from "../api/mockApi";

interface EntitlementsPageProps {
  account: Account;
}

interface FormState {
  levelId: string;
  doorsRaw: string;
  categoryIds: string[];
  effectiveDate: string;
}

function emptyForm(today: string): FormState {
  return { levelId: "", doorsRaw: "", categoryIds: [], effectiveDate: today };
}

export function EntitlementsPage({ account }: EntitlementsPageProps) {
  const today = useMemo(() => todayInTimeZone(new Date()), []);
  const [snapshot, setSnapshot] = useState<EntitlementSnapshot | null>(null);
  const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState<FormState>(() => emptyForm(today));
  const [errors, setErrors] = useState<RuleFormErrors>({});
  const [pendingDraft, setPendingDraft] = useState<RuleDraft | null>(null);
  const [dialogVisible, setDialogVisible] = useState(false);
  const [dialogError, setDialogError] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [writeCount, setWriteCount] = useState(() => getMockWriteCount("entitlement:create"));

  useEffect(() => {
    let cancelled = false;
    loadEntitlementSnapshot()
      .then((data) => {
        if (!cancelled) setSnapshot(data);
      })
      .catch(() => {
        if (!cancelled) setLoadError("规则数据加载失败，请刷新页面重试。");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const groups = useMemo(() => (snapshot ? groupRulesByLevel(snapshot) : []), [snapshot]);
  const stats = useMemo(() => (snapshot ? summarizeSnapshot(snapshot) : null), [snapshot]);

  function updateForm(patch: Partial<FormState>) {
    setForm((current) => ({ ...current, ...patch }));
    setErrors({});
    setNotice("");
  }

  function toggleCategory(categoryId: string) {
    const next = form.categoryIds.includes(categoryId)
      ? form.categoryIds.filter((id) => id !== categoryId)
      : [...form.categoryIds, categoryId];
    updateForm({ categoryIds: next });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot) return;
    const result = validateRuleForm(
      {
        levelId: form.levelId,
        doorsRaw: form.doorsRaw,
        categoryIds: form.categoryIds,
        effectiveDate: form.effectiveDate
      },
      { today, levels: snapshot.levels, categories: snapshot.categories }
    );
    setWriteCount(getMockWriteCount("entitlement:create"));
    if (!result.ok || !result.draft) {
      setErrors(result.errors);
      setNotice("");
      return;
    }
    setErrors({});
    setPendingDraft(result.draft);
    setDialogError("");
    setDialogVisible(true);
  }

  async function handleConfirm() {
    if (!pendingDraft) return;
    const levelName = snapshot?.levels.find((level) => level.id === pendingDraft.levelId)?.name ?? "该等级";
    setSaving(true);
    setDialogError("");
    try {
      const response = await createEntitlement({ actorAccountId: account.accountId, draft: pendingDraft });
      const deferred = pendingDraft.effectiveDate > today;
      setSnapshot(response.snapshot);
      if (!deferred) {
        setExpanded((current) => ({ ...current, [pendingDraft.levelId]: true }));
      }
      setWriteCount(getMockWriteCount("entitlement:create"));
      setDialogVisible(false);
      setPendingDraft(null);
      setForm(emptyForm(today));
      setNotice(
        deferred
          ? `已登记「${levelName}」的待生效规则（${pendingDraft.effectiveDate} 生效），当前规则在生效日前继续有效。`
          : `已启用「${levelName}」的新门数规则，原规则已自动停用并保留在历史中；已扣减记录未受影响。`
      );
    } catch (error) {
      const message = error instanceof MockApiError ? error.message : "启用失败，请稍后重试。";
      setDialogError(message);
    } finally {
      setSaving(false);
    }
  }

  function toggleHistory(levelId: string) {
    setExpanded((current) => ({ ...current, [levelId]: !current[levelId] }));
  }

  if (loadError) {
    return <p className="load-error" data-testid="load-error">{loadError}</p>;
  }

  if (!snapshot || !stats) {
    return <p className="loading" data-testid="entitlements-loading">正在加载会籍权益规则…</p>;
  }

  return (
    <section className="entitlements-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">会籍权益 · 规则配置</span>
          <h2>按会员等级配置每期可用门数</h2>
          <p className="muted">
            每个等级同时只有一条启用规则。启用新规则时，该等级原规则自动停用并保留为历史；历史扣减记录不回滚。
          </p>
        </div>
        <div className="heading-meta">
          <span>{snapshot.timezone}</span>
          <span data-testid="mock-create-count" hidden>mock 写请求：{writeCount}</span>
        </div>
      </div>

      <div className="stat-row" data-testid="summary-stats">
        <article className="stat-card">
          <span>会员等级</span>
          <strong data-testid="stat-levels">{stats.levelCount}</strong>
          <small>
            {stats.emptyLevelCount > 0
              ? `已配置 ${stats.levelCount - stats.emptyLevelCount} / ${stats.levelCount} 个等级`
              : "全部等级均已纳入配置"}
          </small>
        </article>
        <article className="stat-card">
          <span>启用中规则</span>
          <strong data-testid="stat-active">{stats.activeCount}</strong>
          <small>每等级至多 1 条</small>
        </article>
        <article className="stat-card">
          <span>历史规则</span>
          <strong data-testid="stat-history">{stats.historyCount}</strong>
          <small>停用后保留可追溯</small>
        </article>
        <article className="stat-card stat-card-warn">
          <span>待配置等级</span>
          <strong data-testid="stat-empty">{stats.emptyLevelCount}</strong>
          <small>需尽快补齐权益</small>
        </article>
      </div>

      <div className="workspace">
        <aside className="panel form-panel" aria-label="新建门数规则">
          <div className="panel-heading">
            <div>
              <span className="panel-kicker">新建规则</span>
              <h3>配置会籍权益</h3>
            </div>
            <Tag theme="primary" variant="light">每等级 1 条生效</Tag>
          </div>
          <form data-testid="create-form" onSubmit={handleSubmit} noValidate>
            <div className="field">
              <label htmlFor="rule-level">会员等级</label>
              <select
                id="rule-level"
                data-testid="rule-level"
                value={form.levelId}
                onChange={(event) => updateForm({ levelId: event.target.value })}
              >
                <option value="">请选择会员等级</option>
                {snapshot.levels.map((level) => (
                  <option key={level.id} value={level.id}>
                    {level.name}
                  </option>
                ))}
              </select>
              {errors.levelId ? (
                <p className="field-error" data-testid="error-level">{errors.levelId}</p>
              ) : null}
            </div>

            <div className="field">
              <label htmlFor="rule-doors">每期可用门数</label>
              <div className="input-suffix">
                <input
                  id="rule-doors"
                  data-testid="rule-doors"
                  type="number"
                  inputMode="numeric"
                  min={MIN_DOORS}
                  max={MAX_DOORS}
                  step={1}
                  placeholder={`${MIN_DOORS}–${MAX_DOORS}`}
                  value={form.doorsRaw}
                  onChange={(event) => updateForm({ doorsRaw: event.target.value })}
                />
                <span>门/期</span>
              </div>
              <p className="field-hint">允许范围：{MIN_DOORS}–{MAX_DOORS} 的整数，含边界。</p>
              {errors.doors ? (
                <p className="field-error" data-testid="error-doors">{errors.doors}</p>
              ) : null}
            </div>

            <fieldset className="field category-field">
              <legend>可抵扣类别（至少 1 个）</legend>
              <div className="category-list">
                {snapshot.categories.map((category) => (
                  <label className="category-option" key={category.id} htmlFor={`category-${category.id}`}>
                    <input
                      id={`category-${category.id}`}
                      data-testid={`category-${category.id}`}
                      type="checkbox"
                      checked={form.categoryIds.includes(category.id)}
                      onChange={() => toggleCategory(category.id)}
                    />
                    <span>
                      <strong>{category.name}</strong>
                      <small>{category.description}</small>
                    </span>
                  </label>
                ))}
              </div>
              {errors.categories ? (
                <p className="field-error" data-testid="error-categories">{errors.categories}</p>
              ) : null}
            </fieldset>

            <div className="field">
              <label htmlFor="rule-effective-date">生效日期</label>
              <input
                id="rule-effective-date"
                data-testid="rule-effective-date"
                type="date"
                min={today}
                value={form.effectiveDate}
                onChange={(event) => updateForm({ effectiveDate: event.target.value })}
              />
              <p className="field-hint">不早于今天（{today}）。</p>
              {errors.effectiveDate ? (
                <p className="field-error" data-testid="error-effective-date">{errors.effectiveDate}</p>
              ) : null}
            </div>

            <div className="form-actions" data-testid="rule-submit-wrap">
              <Button theme="primary" type="submit" block disabled={saving}>
                保存并启用
              </Button>
              <p className="field-hint">保存前会二次确认，说明原规则停用与扣减记录的影响。</p>
            </div>
          </form>
          {notice ? (
            <p className="save-notice" data-testid="save-notice" role="status">{notice}</p>
          ) : null}
        </aside>

        <div className="level-grid" data-testid="level-groups">
          {groups.map((group) => (
            <LevelCard
              key={group.level.id}
              group={group}
              categoryNamesById={Object.fromEntries(
                snapshot.categories.map((category) => [category.id, category.name])
              )}
              expanded={Boolean(expanded[group.level.id])}
              onToggleHistory={() => toggleHistory(group.level.id)}
            />
          ))}
        </div>
      </div>

      <Dialog
        visible={dialogVisible}
        header="确认启用新规则？"
        confirmBtn="确认启用"
        cancelBtn="取消"
        confirmLoading={saving}
        closeOnOverlayClick={!saving}
        onConfirm={handleConfirm}
        onCancel={() => {
          if (!saving) {
            setDialogVisible(false);
            setPendingDraft(null);
          }
        }}
        body={
          <div className="confirm-body">
            <p className="confirm-text" data-testid="confirm-text">{CONFIRM_TEXT}</p>
            {pendingDraft && snapshot ? (
              <dl className="confirm-summary" data-testid="confirm-summary">
                <div>
                  <dt>会员等级</dt>
                  <dd>{snapshot.levels.find((level) => level.id === pendingDraft.levelId)?.name}</dd>
                </div>
                <div>
                  <dt>每期可用门数</dt>
                  <dd>{pendingDraft.doorsPerPeriod} 门/期</dd>
                </div>
                <div>
                  <dt>生效日期</dt>
                  <dd>{pendingDraft.effectiveDate}</dd>
                </div>
              </dl>
            ) : null}
            {pendingDraft && pendingDraft.effectiveDate > today ? (
              <p className="confirm-text confirm-defer" data-testid="confirm-defer">
                该规则将于 {pendingDraft.effectiveDate} 生效；当前规则在生效日前继续有效，届时自动停用。
              </p>
            ) : null}
            {dialogError ? (
              <p className="field-error" data-testid="confirm-error">{dialogError}</p>
            ) : null}
          </div>
        }
      />
    </section>
  );
}

function LevelCard({
  group,
  categoryNamesById,
  expanded,
  onToggleHistory
}: {
  group: LevelGroup;
  categoryNamesById: Record<string, string>;
  expanded: boolean;
  onToggleHistory: () => void;
}) {
  const { level, activeRule, pendingRules, historyRules, categoryNames, deduction } = group;
  const code = level.code;
  return (
    <article className={`level-card${expanded ? " is-expanded" : ""}`} data-testid={`level-card-${code}`}>
      <header className="level-head">
        <div className="level-name">
          <span className="level-rank">{String(level.rank).padStart(2, "0")}</span>
          <div>
            <h3>{level.name}</h3>
            <small>{activeRule ? "会籍权益规则已启用" : pendingRules.length > 0 ? "待生效规则已创建" : "尚未配置权益规则"}</small>
          </div>
        </div>
        {activeRule ? (
          <Tag theme="success" variant="light">启用中</Tag>
        ) : pendingRules.length > 0 ? (
          <Tag theme="primary" variant="light">待生效</Tag>
        ) : (
          <Tag theme="warning" variant="light">待配置</Tag>
        )}
      </header>

      {activeRule ? (
        <>
          <div className="rule-main">
            <div className="door-metric">
              <span>每期可用门数</span>
              <strong data-testid={`rule-doors-${code}`}>
                {activeRule.doorsPerPeriod}
                <small>门/期</small>
              </strong>
            </div>
            <dl className="rule-meta">
              <div>
                <dt>可抵扣类别</dt>
                <dd className="category-tags">
                  {categoryNames.map((name) => (
                    <span className="category-tag" key={name}>{name}</span>
                  ))}
                </dd>
              </div>
              <div>
                <dt>生效日期</dt>
                <dd>
                  <time dateTime={activeRule.effectiveDate}>{activeRule.effectiveDate}</time>
                </dd>
              </div>
              <div>
                <dt>最近修改</dt>
                <dd data-testid={`rule-modifier-${code}`}>
                  {activeRule.updated_by} · {formatDateTime(activeRule.updated_at)}
                </dd>
              </div>
            </dl>
          </div>

          {deduction ? (
            <p className="deduction-line" data-testid={`deduction-${code}`}>
              本期已扣减 <strong>{deduction.deductedDoors}</strong> 门（{deduction.periodLabel}），扣减记录独立保留。
            </p>
          ) : null}

          <div className="history-block">
            {historyRules.length > 0 ? (
              <>
                <button
                  className="history-toggle"
                  type="button"
                  data-testid={`history-toggle-${code}`}
                  aria-expanded={expanded}
                  onClick={onToggleHistory}
                >
                  <span>历史规则（{historyRules.length}）</span>
                  <span className="chevron" aria-hidden="true">{expanded ? "收起" : "展开"}</span>
                </button>
                {expanded ? (
                  <ul className="history-list" data-testid={`history-list-${code}`}>
                    {historyRules.map((rule) => (
                      <li className="history-item" data-testid={`history-item-${code}`} key={rule.id}>
                        <div className="history-top">
                          <strong>{rule.doorsPerPeriod} 门/期</strong>
                          <span>生效 {rule.effectiveDate}</span>
                        </div>
                        <p>
                          类别：
                          {rule.categoryIds
                            .map((id) => categoryNamesById[id] ?? id)
                            .join("、")}
                        </p>
                        <p className="muted">
                          停用于 {rule.disabledAt ? formatDateTime(rule.disabledAt) : "—"}
                          {rule.disabledBy ? ` · 操作人 ${rule.disabledBy}` : ""}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </>
            ) : (
              <p className="empty-history" data-testid={`no-history-${code}`}>暂无历史规则</p>
            )}
          </div>
        </>
      ) : (
        <div className="empty-state" data-testid={`empty-${code}`}>
          <strong>尚未配置权益规则</strong>
          <p>该等级暂无启用规则，可在左侧新建；保存后即成为当前规则。未来日期将登记为待生效。</p>
        </div>
      )}
      {pendingRules.length > 0 ? (
        <div className="pending-block" data-testid={`rule-pending-${code}`}>
          <span className="pending-title">待生效（{pendingRules.length}）</span>
          <ul>
            {pendingRules.map((rule) => (
              <li key={rule.id}>
                {rule.effectiveDate} 起 · {rule.doorsPerPeriod} 门/期
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </article>
  );
}
