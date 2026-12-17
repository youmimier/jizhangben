# Pocket 1.0 — 个人财务管理与日历记账系统

**记录过去、掌握现在、规划未来。**

Pocket 1.0 是严格按照 Pocket PRD 打造的个人财务规划与月度大日历记账 Web 应用。

## 核心特性

- **工资周期驱动（默认每月 5 日至次月 4 日）**：所有收入计划、预算执行、固定账单与储蓄目标按工资周期独立统计；修改未来模板与预算绝不影响历史周期。
- **大日历核心入口**：完整自然月展示，每日仅展示有效支出总额（无消费日期不显示 ¥0），支持点击日期弹出当日账单抽屉、快速补记与退款冲正。
- **严格区分计划与实际**：
  - 每周期自动生成 ¥5,000 预计收入计划，确认到账后才计入实际收入和账户余额。
  - 默认 7 项支出分类预算（¥4,120，预算分配率 82.4%）+ 储蓄目标（¥880，计划储蓄率 17.6%）。
  - 固定账单（固定账单 ¥520、房租 ¥1,000）每周期自动生成待支付实例且防重复，确认支付后生成正式支出且不重复扣减。
  - 储蓄存入对应真实账户资金转移，绝不重复计作消费支出。
- **财务分析**：每日消费趋势、分类消费占比、分类预算使用率、多工资周期收支对比与累计储蓄趋势（Recharts）。
- **云端数据与导出**：PostgreSQL 12 表规范 Schema（UUID + BIGINT 分 + 唯一约束），支持账单 CSV、预算 CSV 与完整 JSON 备份导出。

## 技术栈

- **前端**：Next.js (App Router) · React · TypeScript · Tailwind CSS · Recharts · TanStack Query · React Hook Form · Zod · Zustand · Day.js
- **后端**：Next.js Route Handlers · Prisma ORM · PostgreSQL

## 本地运行指南

1. 安装依赖并配置环境变量：
   ```bash
   npm install
   cp .env.example .env
   ```
2. 启动数据库（方式 A：使用外部 PostgreSQL 修改 `.env` 中的 `DATABASE_URL`；方式 B：零安装启动内置本地 PostgreSQL 协议服务）：
   ```bash
   npm run db:local
   ```
3. 推送 PostgreSQL 表结构并启动应用：
   ```bash
   npm run db:push
   npm run dev
   ```
4. 打开 `http://localhost:3000`，注册账号即可自动初始化 Pocket 1.0 默认工资周期、预算分类、固定账单与储蓄目标。

## 生产部署（Vercel / Railway / Render / Zeabur + 托管 PostgreSQL）

1. 在 Neon / Supabase / Railway 创建 PostgreSQL 数据库并复制连接串。
2. 在部署平台配置环境变量：`DATABASE_URL` 与 `AUTH_SECRET`（32 位以上随机密钥）。
3. 执行 `npx prisma db push && npm run build`，启动 `npm run start` 即可上线。
