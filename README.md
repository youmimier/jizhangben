# Money Flow · 个人智能预算记账本

清楚知道：现在有多少钱、本周/本月还能花多少、未来计划了多少支出、最终能存下多少。

- 技术栈：Vue 3 + Vite + TypeScript + Pinia + Dexie(IndexedDB) + ECharts
- 数据全部保存在浏览器本地，无后端、无账号
- 金额一律整数分存储，日期一律本地日期字符串

## 运行

```bash
npm install
npm run dev        # 开发，默认 http://localhost:5173
npm run build      # 类型检查 + 生产构建
npm run preview    # 预览构建产物
npm test           # 单元测试（Vitest）
npm run deploy     # 构建并发布到 Cloudflare Pages（首次需 npx wrangler login）
```

部署细节见 `docs/03-部署.md`（含拖拽上传与 Git 自动部署两种备用方式）。

浏览器端到端验收（真实 IndexedDB，需先 `npm run build` 并 `npx vite preview --port 8099`）：

```bash
node scripts/e2e-phase1.mjs   # 设预算 → 记账 → 首页口径 → 刷新 → 修改 → 删除
node scripts/e2e-phase2.mjs   # 智能推荐 → 计划占用 → 确认记账 → 周期账单 → 预测
node scripts/e2e-phase3.mjs   # 储蓄目标 → 存取 → 固定储蓄 → 结余转存
node scripts/e2e-phase4.mjs   # 统计图表 → 导出 → 导入 → 清空 → PWA
node scripts/e2e-backup.mjs   # 首页备份提醒 → 一键导出 → 导入前快照 → 快照恢复
node scripts/e2e-income.mjs   # 周期收入（工资）→ 待确认收入 → 确认入账
node scripts/smoke.mjs        # 基础渲染与设置持久化（4173 端口）
```

## 当前进度

| 阶段 | 内容 | 状态 |
|---|---|---|
| 第一步 | 需求分析、数据库设计、项目框架 | ✅ 已完成 |
| 第一阶段 | 分类管理、收支记账、月/周/分类预算、首页计算 | ✅ 已完成 |
| 第二阶段 | 智能预算推荐、计划支出、周期账单、月底预测 | ✅ 已完成 |
| 第三阶段 | 储蓄总览、固定储蓄、储蓄目标、结余转存 | ✅ 已完成 |
| 第四阶段 | ECharts 统计、备份恢复、PWA、跨端收尾 | ✅ 已完成 |
| v1.3 增强 | 备份提醒与本地快照、周期收入（工资） | ✅ 已完成 |

V1.0 的五个模块与设置页均已实现并接入真实 IndexedDB，**没有任何假账单**：
记账、预算、计划支出、周期账单、储蓄、结余转存、统计图表、导入导出全部可实际操作。
`npm test` 覆盖金额与业务规则（128 个），`scripts/e2e-phase*.mjs` 覆盖四个阶段的真实浏览器流程。
设置页还提供「数据自检」（账单月份、计划与账单对应、储蓄余额、结余报告）与可一键清除的演示数据；CSV 可按月导出。

v1.3 增强：

- **备份提醒**：首页在超过 7 天没备份时提示，可一键导出 JSON；设置页显示上次备份时间。
- **本地快照**：导入、清空、恢复前自动保存一份完整数据（最多 3 份），误操作可一键回滚。
- **周期收入**：周期账单支持收入类型（工资、房租收入），到期生成待确认收入，确认后入账且不占用预算。

## 目录结构

```
money-flow/
├── docs/
│   ├── 01-需求分析.md          # 概念边界、权威公式、状态机、异常处理
│   └── 02-数据库设计.md        # 表结构、索引、事务边界、一致性检查
├── public/                    # manifest、sw.js、PWA 图标
├── scripts/
│   ├── smoke.mjs               # 浏览器冒烟验证（Playwright）
│   └── shots.mjs               # 截图脚本
├── src/
│   ├── components/
│   │   ├── BottomNavigation.vue
│   │   ├── MoneyCard.vue / BudgetProgress.vue / CategoryIcon.vue
│   │   ├── AppSheet.vue / ConfirmDialog.vue
│   │   ├── MonthSwitcher.vue / EmptyState.vue
│   │   ├── PlansPanel.vue / RecurrencesPanel.vue
│   │   ├── PlanConfirmSheet.vue / RecommendationSheet.vue
│   │   ├── SavingsGoalSheet.vue / SavingsMovementSheet.vue
│   │   ├── SavingsPlanSheet.vue / MonthClosingSheet.vue
│   │   └── PhasePlaceholder.vue
│   ├── db/
│   │   ├── db.ts               # Dexie 实例
│   │   ├── schema.ts           # 表结构与索引（当前 v2）
│   │   ├── migrations.ts       # 升级登记处
│   │   ├── seed.ts             # 默认分类/账户/设置（幂等）
│   │   └── ids.ts              # 确定性 ID
│   ├── router/index.ts
│   ├── services/
│   │   ├── calculation.ts      # 纯函数计算核心（唯一公式来源）
│   │   ├── budgetService.ts    # 预算读写、周分配、资金聚合
│   │   ├── transactionService.ts # 账单增删改查与校验
│   │   ├── categoryService.ts  # 分类管理（停用优先于删除）
│   │   ├── plannedService.ts   # 计划支出：占预算、确认幂等
│   │   ├── recurrenceService.ts # 周期账单：只生成待确认计划
│   │   ├── forecastService.ts  # 月底结余估算
│   │   ├── recommendationService.ts # 智能预算推荐
│   │   ├── savingsService.ts   # 储蓄目标、存取、固定储蓄、结余转存
│   │   ├── analyticsService.ts # 统计聚合与事实型总结
│   │   ├── exportService.ts    # JSON/CSV 导出、导入、清空
│   │   ├── consistencyService.ts # 数据自检与可确定修复
│   │   └── demoService.ts      # 演示数据（带 demo- 前缀，可一键清除）
│   ├── stores/
│   │   ├── settingsStore.ts
│   │   ├── transactionStore.ts
│   │   ├── budgetStore.ts
│   │   ├── planningStore.ts
│   │   └── savingsStore.ts
│   ├── styles/                 # tokens / base / layout
│   ├── types/models.ts         # 领域模型（唯一类型来源）
│   ├── utils/
│   │   ├── money.ts            # 整数分运算与格式化
│   │   ├── date.ts             # 本地日期、周、月计算
│   │   ├── validation.ts       # 输入校验
│   │   └── plain.ts            # 落库前移除 Vue Proxy
│   ├── views/                  # 首页 / 预算 / 记账 / 统计 / 存钱 / 设置
│   ├── App.vue
│   └── main.ts
├── tests/                      # 128 个单元/服务测试 + 数据层冒烟测试
├── package.json
└── vite.config.ts
```

四个阶段的功能已全部实现。`npm run build` 产物可直接部署到 Cloudflare Pages（SPA 回退到 `index.html`），
`public/icons` 由 `node scripts/gen-icons.mjs` 生成。

## 四条开发铁律

1. **唯一公式**：预算/资金/预测的算法只写在 `services/calculation.ts`，页面不自己算。
2. **金额用整数分**：字段名 `xxxCents`，展示才 `/100`。
3. **日期用本地字符串**：禁止 `new Date('YYYY-MM-DD')`，统一 `parseDateKey()`。
4. **落库用 `toPlain()`**：Vue 响应式 Proxy 直接 put 会抛 `DataCloneError`。

更多约定见 `docs/`。
