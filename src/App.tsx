import { useMemo, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import seed from "../mock/entitlements.json";
import { AppShell } from "./components/AppShell";
import { ForbiddenPage } from "./components/ForbiddenPage";
import { EntitlementsPage } from "./pages/EntitlementsPage";
import { AcademyOverviewPage } from "./pages/AcademyOverviewPage";
import { canConfigureEntitlements } from "./domain/permissions";
import { Account, EntitlementSnapshot } from "./domain/types";

const STORAGE_KEY = "academy-demo-account";
const accounts = (seed as EntitlementSnapshot).accounts;

function initialAccountId(): string {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved && accounts.some((account) => account.accountId === saved)) return saved;
  } catch {
    // 演示环境的 localStorage 可能被禁用，退回默认身份即可。
  }
  return accounts[0]?.accountId ?? "";
}

export default function App() {
  const [accountId, setAccountId] = useState(initialAccountId);
  const account = useMemo<Account>(
    () => accounts.find((item) => item.accountId === accountId) ?? accounts[0],
    [accountId]
  );

  function switchAccount(nextAccountId: string) {
    setAccountId(nextAccountId);
    try {
      window.localStorage.setItem(STORAGE_KEY, nextAccountId);
    } catch {
      // 忽略存储失败：当前会话内仍可切换演示身份。
    }
  }

  return (
    <BrowserRouter>
      <AppShell account={account} accounts={accounts} onSwitchAccount={switchAccount}>
        <Routes>
          <Route
            path="/academy"
            element={<AcademyOverviewPage account={account} />}
          />
          <Route
            path="/academy/settings/entitlements"
            element={
              canConfigureEntitlements(account) ? (
                <EntitlementsPage account={account} />
              ) : (
                <ForbiddenPage account={account} />
              )
            }
          />
          <Route path="/" element={<Navigate to="/academy" replace />} />
          <Route path="*" element={<Navigate to="/academy" replace />} />
        </Routes>
      </AppShell>
    </BrowserRouter>
  );
}
