# Mock 数据说明

本目录是页面唯一数据源，全部内容为虚构演示数据。页面通过 `src/api/mockApi.ts` 读取并深拷贝到内存，刷新页面即回到种子状态。

## 文件

- `entitlements.json`：会员等级、课程类别、演示账号、权益规则、扣减汇总。

## 顶层结构

| 字段 | 说明 |
| --- | --- |
| `org_id` / `site_id` | 组织与站点 UUID，所有规则行复用 |
| `generatedAt` / `timezone` | 数据生成时间与展示时区（Asia/Shanghai） |
| `levels` | 会员等级字典：`id`、`code`、`name`、`rank` |
| `categories` | 课程类别字典：`id`、`name`、`description` |
| `accounts` | 演示账号：`accountId`、`name`、`role`、`siteScope`、`permissions` |
| `rules` | 权益规则行，见下表 |
| `deductionSummary` | 各等级本期扣减汇总，独立于规则生命周期 |

## 规则字段

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| `id` | UUID | 唯一 |
| `org_id` / `site_id` | UUID | 与顶层一致 |
| `levelId` | string | 必须存在于 `levels` |
| `doorsPerPeriod` | integer | 0–50（含边界） |
| `categoryIds` | string[] | 至少 1 个、不重复、均存在于 `categories` |
| `effectiveDate` | YYYY-MM-DD | 合法日历日期 |
| `status` | string | `active`、`inactive` 或 `pending`（未来生效）；`inactive` 必填停用字段 |
| `disabledAt` / `disabledBy` | timestamp / string | `inactive` 规则必填 |
| `created_at` / `created_by` | timestamp / string | 审计字段 |
| `updated_at` / `updated_by` | timestamp / string | 卡片“最近修改”来源 |
| `deleted_at` | timestamp \| null | 逻辑删除；种子数据均为 null |

不变量：

1. 同一等级最多一条 `active` 规则。
2. `deductionSummary` 每个等级一条，启用/停用规则不会改动它。
3. 历史按生效日期倒序、再按 `updated_at` 倒序展示。
4. 不出现价格、金额、手机号、邮箱、证件号等字段。

## 种子覆盖

| 等级 | 当前规则 | 历史 | 本期已扣减 | 覆盖形态 |
| --- | --- | --- | --- | --- |
| 标准会员 | 12 门，行业研讨 + 技能实训，2026-10-01 | 2 条（10 门、8 门） | 8 | 有当前 + 多历史 |
| 专业会员 | 24 门，行业研讨 + 技能实训 + 政策解读，2026-11-01 | 1 条（18 门） | 15 | 有当前 + 单历史 |
| 企业会员 | 40 门，全部 4 类，2026-09-15 | 0 条 | 26 | 有当前无历史 |
| 战略伙伴会员 | 无 | 0 条 | 0 | 空状态 |

演示账号：

| accountId | 姓名 | 角色 | 配置权限 |
| --- | --- | --- | --- |
| `acc-lin` | 林知夏 | 学院管理员 | 有 |
| `acc-gu` | 顾砚秋 | 教务管理员 | 有 |
| `acc-zhou` | 周雨桐 | 运营专员 | 无（仅 `academy.entitlement.view`） |
| `acc-shen` | 沈观澜 | 数据审计员 | 无（仅 `academy.entitlement.view`） |
| `acc-near` | 唐近 | 运营主管 | 无（仅 `academy.entitlement.config.read` 相近权限，用于精确匹配回归） |

## 写入行为

`createEntitlement` 的校验顺序：

1. 账号存在且拥有 `academy.entitlement.config`，否则 `FORBIDDEN`。
2. 等级、门数、类别、日期均合法，否则 `VALIDATION`。
3. 旧 `active` 规则改为 `inactive`，写入 `disabledAt`、`disabledBy`；旧规则的 `updated_at` / `updated_by` 同步为停用时间与操作人。
4. 新规则插入为 `active`，`updated_by` 为当前账号姓名。
5. 仅第 3–4 步成功后增加 `entitlement:create` 写请求计数；`deductionSummary` 不变。

## 替换为真实接口

保持 `src/api/mockApi.ts` 导出的两个函数签名不变，将其改为 HTTP 调用即可。建议响应结构、错误码和字段约定见仓库根 `README.md` 的“Mock 对接点”。本目录数据仅用于本地演示与自动化验收，不进入生产。
