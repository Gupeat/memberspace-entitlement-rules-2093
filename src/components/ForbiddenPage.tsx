import { Link } from "react-router-dom";
import { ENTITLEMENT_CONFIG_PERMISSION, Account } from "../domain/types";

export function ForbiddenPage({ account }: { account: Account }) {
  return (
    <section className="forbidden" data-testid="forbidden-page">
      <div className="forbidden-code">403</div>
      <h2>没有访问权限</h2>
      <p>
        当前账号 <strong data-testid="forbidden-account">{account.name}</strong>
        （{account.role}）缺少权限
        <code data-testid="forbidden-permission">{ENTITLEMENT_CONFIG_PERMISSION}</code>
        ，无法访问会籍权益门数规则配置页。
      </p>
      <p className="muted">如需调整规则，请联系学院管理员，或切换到具备配置权限的演示身份。</p>
      <Link className="t-button t-button--theme-primary t-button--variant-base" to="/academy">
        返回工作台
      </Link>
    </section>
  );
}
