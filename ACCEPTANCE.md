# 验收报告

状态：**PASS**

- 开始时间：2026/11/26 18:52:25（Asia/Shanghai）
- 结束时间：2026/11/26 18:53:26
- 通过步骤：10/10
- 证据文件：7

## 执行步骤

| # | 步骤 | 结果 | 耗时 | 日志 |
| --- | --- | --- | --- | --- |
| 1 | 数据审计（独立读取 mock JSON） | PASS | 181 ms | [`artifacts/logs/data.log`](artifacts/logs/data.log) |
| 2 | 负例校验（坏数据/坏文本/坏证据必须被拒绝） | PASS | 181 ms | [`artifacts/logs/negative.log`](artifacts/logs/negative.log) |
| 3 | 内容审计（依赖白名单/敏感信息/绝对路径/边界） | PASS | 225 ms | [`artifacts/logs/content.log`](artifacts/logs/content.log) |
| 4 | 生产构建（先做 TypeScript 类型检查） | PASS | 43713 ms | [`artifacts/logs/build.log`](artifacts/logs/build.log) |
| 5 | 独立类型检查 | PASS | 5542 ms | [`artifacts/logs/typecheck.log`](artifacts/logs/typecheck.log) |
| 6 | 单元测试（权限/边界/确认文案/分组/写计数） | PASS | 2807 ms | [`artifacts/logs/unit.log`](artifacts/logs/unit.log) |
| 7 | 端到端验收（Playwright + 固定时钟 + 6 张证据截图） | PASS | 8286 ms | [`artifacts/logs/e2e.log`](artifacts/logs/e2e.log) |
| 8 | 最终内容审计（含本轮日志、e2e 结果与转义文本） | PASS | 223 ms | [`artifacts/logs/content-final.log`](artifacts/logs/content-final.log) |
| 9 | 证据校验（SHA-256 / 字节 / 生成时间 / 必需项） | PASS | 0 ms | - |
| 10 | 测试数与源码用例数一致 | PASS | 0 ms | - |

## 证据（SHA-256 / 字节 / 生成时间）

| 文件 | SHA-256 | 字节 | 生成时间 |
| --- | --- | --- | --- |
| [`docs/screens/entitlements-groups.png`](docs/screens/entitlements-groups.png) | `5d87d35e9fb68e44cc4260ffe74cf73c36276eb9484f38074cda921f893c3161` | 175838 | 2026/11/26 18:53:24 |
| [`docs/screens/door-51-range.png`](docs/screens/door-51-range.png) | `ff271262eb6e58dc5ed8f9b93fbf672596cdb850abb309fc61e41edf02f3d185` | 157809 | 2026/11/26 18:53:21 |
| [`docs/screens/forbidden-403.png`](docs/screens/forbidden-403.png) | `2b48580aa1a968bc78349ecb01a42e517472f30ea26bad4614f27d3a7e610205` | 46787 | 2026/11/26 18:53:24 |
| [`docs/screens/entitlements-no-history.png`](docs/screens/entitlements-no-history.png) | `bb5dad41f05b91558ed21bba2d28eebcd5777ce2ff3132e884f318b3d7e6474f` | 23301 | 2026/11/26 18:53:24 |
| [`docs/screens/entitlements-empty.png`](docs/screens/entitlements-empty.png) | `6e780c4e7b1557961913ccb3bc2f4ae3884408d7bcecb5472305dcabb3826c74` | 13599 | 2026/11/26 18:53:24 |
| [`docs/screens/confirm-enable-dialog.png`](docs/screens/confirm-enable-dialog.png) | `cb6c7ddb968098cf98766b6d5a22443ce11e9073b5e91fe6e9bfb303b13aade2` | 147022 | 2026/11/26 18:53:23 |
| [`artifacts/e2e-result.json`](artifacts/e2e-result.json) | `ba187499ea53e2fb588170d5291258f982bc8ade8df63df5d35dd87c4a2ab4bf` | 6958 | 2026/11/26 18:53:25 |

## 验收点

- AC1：多等级当前规则与可折叠历史 → `docs/screens/entitlements-groups.png`
- AC2：门数 51 无法保存并提示 0–50 → `docs/screens/door-51-range.png`
- AC3：运营专员直达 403 → `docs/screens/forbidden-403.png`
- 扩展：空状态、无历史状态、启用确认文案 → 其余三张截图

## 复现

```bash
pnpm verify
```

脚本会先写入 RUNNING/FAIL，再执行全部步骤；所有截图与结果文件必须由本次运行新生成，哈希、字节数与生成时间均从文件重新计算。
