import { ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import { Account } from "../domain/types";
import { canConfigureEntitlements } from "../domain/permissions";

interface AppShellProps {
  account: Account;
  accounts: Account[];
  onSwitchAccount: (accountId: string) => void;
  children: ReactNode;
}

export function AppShell({ account, accounts, onSwitchAccount, children }: AppShellProps) {
  const showEntitlements = canConfigureEntitlements(account);
  return (
    <div className="shell">
      <aside className="sidebar">
        <Link className="brand" to="/academy">
          <span className="brand-mark">会</span>
          <span>
            <strong>会员空间平台</strong>
            <small>园区学院工作台</small>
          </span>
        </Link>
        <nav aria-label="工作台菜单" className="nav">
          <NavLink className="nav-item" to="/academy" end>
            工作台概览
          </NavLink>
          {showEntitlements ? (
            <NavLink className="nav-item" to="/academy/settings/entitlements" data-testid="nav-entitlements">
              会籍权益门数规则
            </NavLink>
          ) : null}
        </nav>
        <div className="sidebar-note">
          <strong>当前站点</strong>
          <span>{account.siteScope}</span>
          <span className="mono">org · 园区运营主体</span>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <div>
            <span className="topbar-eyebrow">学院 v1 · 会籍权益</span>
            <h1>工作台会籍权益门数规则配置</h1>
          </div>
          <label className="account-switcher">
            <span>演示身份</span>
            <select
              aria-label="演示身份"
              data-testid="account-switcher"
              value={account.accountId}
              onChange={(event) => onSwitchAccount(event.target.value)}
            >
              {accounts.map((item) => (
                <option key={item.accountId} value={item.accountId}>
                  {item.name} · {item.role}
                </option>
              ))}
            </select>
          </label>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
