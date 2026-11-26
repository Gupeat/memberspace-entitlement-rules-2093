import { Link } from "react-router-dom";
import { Account } from "../domain/types";
import { canConfigureEntitlements } from "../domain/permissions";

export function AcademyOverviewPage({ account }: { account: Account }) {
  const canConfig = canConfigureEntitlements(account);
  return (
    <section className="overview">
      <div className="page-heading">
        <div>
          <span className="eyebrow">工作台</span>
          <h2>你好，{account.name}</h2>
          <p className="muted">
            当前身份：{account.role} · 站点：{account.siteScope}。本演示聚焦会籍权益门数规则配置。
          </p>
        </div>
      </div>
      <div className="overview-grid">
        <article className="panel">
          <span className="panel-kicker">会籍权益</span>
          <h3>门数规则配置</h3>
          <p className="muted">
            按会员等级配置每期可用门数、可抵扣类别与生效日期，并保留可追溯的历史规则。
          </p>
          {canConfig ? (
            <Link className="text-link" to="/academy/settings/entitlements">
              进入规则配置 →
            </Link>
          ) : (
            <p className="inline-warning" data-testid="overview-no-permission">
              当前账号没有 <code>academy.entitlement.config</code> 权限，无法进入配置页。
            </p>
          )}
        </article>
        <article className="panel">
          <span className="panel-kicker">账号权限</span>
          <h3>当前账号能力</h3>
          <ul className="permission-list">
            {account.permissions.map((permission) => (
              <li key={permission}>
                <code>{permission}</code>
              </li>
            ))}
          </ul>
        </article>
      </div>
    </section>
  );
}
