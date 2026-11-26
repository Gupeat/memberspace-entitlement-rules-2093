# 工作台会籍权益门数规则配置

学院 v1 · 会籍权益配置页，路由 `/academy/settings/entitlements`。本仓库是 #2093 的候选交付，只包含前端页面、内存 mock、测试与验收脚本，不包含后端、小程序或真实账号数据。

> 所有会员等级、课程类别、账号、规则与扣减数据均为虚构演示数据，不对应任何真实企业、客户或个人信息。

## 页面与验收映射

| 验收点 | 页面表现 | 自动化证据 |
| --- | --- | --- |
| AC1 多等级当前规则 + 历史 | 四个等级卡片按 rank 排列；当前规则显示门数、类别、生效日期、最近修改人/时间；历史默认折叠，展开显示停用信息 | `docs/screens/entitlements-groups.png` |
| AC2 门数 51 无法保存 | 输入 51 提交后显示“每期可用门数需在 0–50 之间。”，不打开确认弹窗、不产生写请求 | `docs/screens/door-51-range.png` |
| AC3 运营专员直达 403 | 无 `academy.entitlement.config` 的账号看不到菜单，直达路由渲染 403 页面 | `docs/screens/forbidden-403.png` |
| 空状态 / 无历史 | 无启用规则的等级显示“尚未配置权益规则”；有启用规则但无历史的等级显示“暂无历史规则” | `docs/screens/entitlements-empty.png`、`docs/screens/entitlements-no-history.png` |
| 启用确认文案 | 确认弹窗包含“启用后该等级原规则自动停用，已扣减的记录不受影响”。 | `docs/screens/confirm-enable-dialog.png` |

## 功能

- 菜单项“会籍权益门数规则”仅对拥有 `academy.entitlement.config` 的账号可见。
- 按会员等级分组；每等级至多一条启用规则，启用新规则时原规则进入历史。
- 新建表单：等级字典下拉、门数 0–50 的整数、类别多选至少 1 个、生效日期不早于今天。
- 提交后二次确认；确认文案固定，确认成功才写入 mock。
- 规则卡片显示最近修改人和时间；历史可折叠/展开，启用成功后自动展开该等级历史。
- “本期已扣减”来自独立的 `deductionSummary`，启用新规则不会改写它，用于表达“已扣减的记录不受影响”。
- 无权限直达 403；账号可通过右上角“演示身份”切换，选择保存在浏览器本地存储。

## Mock 对接点

- 数据源：`mock/entitlements.json`，包含 `levels`、`categories`、`accounts`、`rules`、`deductionSummary`。
- 访问层：`src/api/mockApi.ts` 深拷贝种子数据到内存，暴露：
  - `loadEntitlementSnapshot(): Promise<EntitlementSnapshot>`
  - `createEntitlement({ actorAccountId, draft }): Promise<{ ruleId, snapshot }>`
  - `getMockWriteCount("entitlement:create")`、`getMockRequestLog()`、`resetMockApi()`
- 校验在 `src/domain/entitlements.ts` 纯函数中完成，API 层再做权限、字典与日期复核；只有全部通过才增加写请求计数。
- 建议的生产接口契约（替换 `mockApi.ts` 即可，页面不感知）：
  - `GET /academy/api/entitlements?org_id={uuid}&site_id={uuid}` → `EntitlementSnapshot`
  - `POST /academy/api/entitlements/rules`，请求体 `{ levelId, doorsPerPeriod, categoryIds, effectiveDate }`，请求头携带当前账号标识 → `{ ruleId, snapshot }`
  - 失败响应统一 `{ code: "FORBIDDEN" | "VALIDATION", message: string }`，HTTP 403 / 422；`CONFLICT`/409 是生产接口预留分支，当前 mock 不会抛出，重复启用由派生逻辑防止。
- 字段沿用统一业务约定：规则行含 `id`、`org_id`、`site_id`、`created_at`、`created_by`、`updated_at`、`updated_by`、`deleted_at`；规则行主键使用 UUID；不出现金额字段。
- 字典键约定：会员等级、课程类别、演示账号的主键分别是 `lvl-`、`cat-`、`acc-` 前缀短码（字典键，不是业务表 UUID）；接入 S2-CRM/S2-IAM 时按该约定映射，不要把这些短码当业务表主键。
- 依赖工单替换点：
  - S2-CRM：会员等级与课程类别字典、扣减汇总。
  - S2-WB：工作台菜单与路由挂载。
  - S2-IAM：账号身份与权限集合。

替换步骤：保持 `EntitlementSnapshot` 类型不变，把 `loadEntitlementSnapshot` 与 `createEntitlement` 改为真实 HTTP 调用；页面上的调试计数已隐藏，只保留给自动化断言，联调时可替换为接口状态或移除。仓库内不保存任何密钥，生产环境通过环境变量注入访问凭证。

## 权限对接点

- 配置权限码：`academy.entitlement.config`；只读权限码：`academy.entitlement.view`（当前仅用于数据语义，不控制本页菜单）。
- 菜单可见性：`src/components/AppShell.tsx` 使用 `canConfigureEntitlements(account)` 精确匹配权限码。
- 路由守卫：`src/App.tsx` 在渲染页面前再次判定，无权限账号直达时渲染 `ForbiddenPage`（403）。
- 403 页面展示当前账号、缺失权限码和“返回工作台”入口。
- 账号来源：`mock/entitlements.json` 的 `accounts`；演示身份切换仅用于本地验收。生产接入时以 S2-IAM 的当前登录账号与权限集合为准。
- 前端权限只负责展示与路由体验，生产后端必须在写接口上再次校验 `academy.entitlement.config`，不能信任客户端判断。

## 运行

要求 Node.js 20+，仓库已锁定依赖版本。

```bash
pnpm install
pnpm dev          # 本地开发服务 127.0.0.1:5173
pnpm build        # 类型检查 + 生产构建
pnpm preview      # 预览服务 127.0.0.1:4173
```

页面入口：`127.0.0.1:5173/academy/settings/entitlements`。

## 测试

```bash
pnpm test          # 领域与 mock API 单元测试
pnpm check         # 独立读取 mock JSON 的数据审计
node scripts/negative-checks.mjs   # 负例：坏数据/坏文本/坏证据必须被拒绝
pnpm typecheck
```

单元测试覆盖：权限矩阵（有/无配置权限）、门数 0/50/51 与非法值、类别至少 1 个、过去日期拒绝、确认文案、分组顺序、每等级唯一启用规则、历史顺序、统计派生、启用后停用与扣减汇总不变、未来日期只登记待生效、mock 写计数。

## 验收

```bash
pnpm verify
```

`scripts/run_acceptance.mjs` 会先把 `artifacts/acceptance.json` 与 `ACCEPTANCE.md` 写成 RUNNING/FAIL，再依次执行数据审计、负例、内容审计、构建、类型检查、单元测试与 Playwright 端到端测试，最后校验截图的 SHA-256、字节数与生成时间，全部通过才写 PASS。任一步失败都会保留失败日志并以非零码退出。

端到端测试使用固定时钟 `2026-11-25T10:00:00+08:00`、上海时区与 1440×1100 视口，启动本地预览服务并自动查找 Edge/Chrome，无需联网。截图写入 `docs/screens/`，运行日志写入 `artifacts/logs/`。

截图哈希是「本仓库参考环境」的指纹，用于发现证据漂移，不承诺跨操作系统/字体/DPR 的字节级一致；验收判断以图像内容与 `docs/screens/` 中记录的哈希为准。

## 数据与范围

- 4 个会员等级：标准会员、专业会员、企业会员、战略伙伴会员。
- 4 个课程类别：行业研讨、技能实训、政策解读、私董会。
- 5 个虚构演示账号：两个有配置权限（学院管理员、教务管理员），两个仅只读（运营专员、数据审计员），一个仅持相近权限（运营主管，`academy.entitlement.config.read`）用于精确匹配回归。
- 6 条规则覆盖：启用中、有历史、无历史、空等级四种形态。
- 生效语义：生效日期为今天时，确认后立即启用并停用该等级当前规则；生效日期在未来时，登记为“待生效”，当前规则在生效日前继续有效，到期由后端调度切换（本单 mock 仅展示待生效状态，不自动到点切换）。
- 本单不含后端/数据库、小程序、真实鉴权与消息通知；这些由依赖工单提供，本页通过上述 mock 与权限对接点衔接。
