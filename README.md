# 窈歌AI 小说创作 MVP

基于 Next.js 15、React 18、Supabase 与 Vercel AI SDK 的成人虚构小说创作应用。快速捏脸支持通过预设标签和自定义内容组合故事；进阶创作支持自由输入完整的故事设定。

参见[创作工作台路线图](docs/CREATION_ROADMAP.md)。

## 本地开发

要求 Node.js 22.14 或更新版本、Docker 和 Supabase CLI。`.nvmrc` 与 Web/mobile CI 使用同一 Node 版本；当前 Supabase SDK 要求 Node 22+ 及原生 WebSocket。

```bash
npm ci
cp .env.example .env.local
supabase start
supabase db reset
npm run dev
```

数据库迁移的唯一可信来源是 [supabase/migrations](supabase/migrations)。不要在 SQL Editor 手工执行根目录脚本；旧的零散 SQL 已移除。

邮箱注册必须把邀请码放入 Supabase `signUp` 的用户 metadata。`auth.users` 触发器会锁定邀请码、核验有效期/禁用状态/使用上限，并在同一事务创建钱包、兑换记录和额度账本。邀请码不允许匿名读取。

## 环境变量

以 [.env.example](.env.example) 为准。关键约束：

- `SUPABASE_SERVICE_ROLE_KEY` 只能存在于 Vercel 服务端环境。
- AI Key 只从环境变量读取，绝不写入 `system_configs`。
- `ADMIN_USER_IDS` 是逗号分隔的 Supabase 用户 UUID；邮箱不能授予管理员权限。
- `DISCOURSE_SSO_ENABLED=false` 是默认值。SSO 测试全通过前不要开启。
- `CRON_SECRET` 保护记忆 worker；`REPORT_HASH_SECRET` 用于 IP HMAC，不保存原始 IP。

## 首次引导

空库迁移后，用 Service Role 创建首位管理员及高熵邀请码：

```bash
NEXT_PUBLIC_SUPABASE_URL=... \
SUPABASE_SERVICE_ROLE_KEY=... \
npm run bootstrap -- --admin-email owner@example.com --invite-count 10 --credits 20 --expires-days 30
```

命令只显示一次随机临时密码与邀请码。把输出的管理员 UUID 写入 Vercel 的 `ADMIN_USER_IDS`，首次登录后立即轮换密码。

## 可靠性设计

- `/api/generate` 只接收结构化指令；设定、最近章节和 Lorebook 由服务端读取。
- 每次生成以 UUID `requestId` 原子预留额度；账本不可变，重复请求不重复扣费，零输出最多退款一次。
- `/api/gacha/start` 在任何模型请求开始前一次性预留 3 点，并签发三个受限子请求。
- 正式保存或改写章节后会立即唤起记忆 worker；数据库在同一事务中创建或重排唯一 `memory_jobs`，Supabase Cron 每分钟补偿未处理任务（需应用 `20261115000000_reduce_memory_retry_latency.sql`）。worker 按章节顺序领取并最多重试 5 次；通过 `commit_claimed_memory_job` 核对领取时间、正文指纹和上下文版本，再原子写入 Lorebook、章节标题、长期大纲和任务状态。过期 worker 无法提交或更改新任务的重试状态。页面会区分章节已提交、记忆更新中和记忆更新完成。
- 质检通过凭据绑定正文与上下文版本；修改原始设定、设定卡、连续性状态或记忆进度会使旧凭据失效，评审期间发生变化也不会签发通过凭据。复核旧章使用前章快照中的记忆，逐段阻断意见会阻止保存。
- 明确确认跳过失败记忆后，会同步推进连续性游标并保留历史快照；`memorySkippedChapters` 记录未提取的章节并传给后续模型，避免把它们当作已有事实。跳过较早章节后仍需等待其余章节的记忆处理。
- 长期大纲完整保存；模型调用只选取近期大纲和有预算的连载事实、用户设定卡。修改较新的章节时，即使旧大纲在历史版本中已截断，也会保留能够恢复的前章摘要。
- 记忆更新只读取最多 64 张用户设定卡（置顶优先），不再读取重复的自动记忆卡或全书档案卡；人物和事实卡只写本章新增、变化的条目，完整连续性状态仍原子保存。提取提示词内的未决线索也遵守 12,000 字符记忆预算，不再额外附上全部历史 key。`[ai.memory.finish]` 记录模型耗时、输入/输出字符数与 token 用量，`[memory.job.completed]` 记录读取、提取、合并和提交耗时及卡片写入数；失败日志记录所处阶段，便于区分模型延迟、数据库耗时和重试等待。
- `rate_limits` 仅保留两天窗口记录，Supabase Cron 每日清理过期数据。
- 草稿暂存使用 revision compare-and-swap；只有同一草稿的正文发生分叉时才显示版本选择界面。界面称为“当前版本”和“另一版本”；用户选择前不覆盖任何版本。正式保存会把草稿提交为章节，并自动启动记忆更新。
- 公开阅读由服务端安全字段查询提供。年龄确认前不读取正文；页面统一 `noindex,nofollow`，公开数据不含 premise、prompt、模型、长期大纲或 Lorebook。
- 过期 SSO nonce 和 binding intent 每日 03:00 自动清理。

## Vercel / Supabase 部署

1. 新建独立 Supabase 项目，从空库执行 `supabase db push`。
   已有项目须先应用 `20261116001000_guard_memory_claim_commit.sql` 和 `20261116002000_bind_reviews_to_context.sql`，再部署本次应用代码；迁移会使旧质检凭据失效，待保存草稿需要重新质检。
   Web 应用的构建与运行环境需使用 Node.js 22.14 或更新版本；已有 Vercel 项目也需核对 Node.js Version 设置。
2. 在 Vercel 配置 `.env.example` 中的所有必要变量；不要设置数据库中的 API Key。
3. 在 Vercel 设置随机的 `CRON_SECRET`，并确认生产域名。
4. 在 Supabase Vault 创建以下两个 secret；不要把值写进迁移或普通配置表：

   ```sql
   select vault.create_secret('https://your-production-domain.example', 'memory_worker_app_url', 'Vercel production origin');
   select vault.create_secret('same-random-value-as-vercel', 'memory_worker_cron_secret', 'Memory worker bearer secret');
   ```

   `20260921000000_schedule_memory_worker.sql` 会安装 `pg_cron`/`pg_net`；后续 `20261115000000_reduce_memory_retry_latency.sql` 将补偿频率改为每分钟，安全调用 worker。可在 `cron.job`、`cron.job_run_details` 和 `net._http_response` 检查执行结果。
5. 运行 bootstrap，配置 `ADMIN_USER_IDS`，用邀请码完成一次真实注册。
6. 在非生产项目演练生成、抽卡、断流退款、草稿冲突、18+ 分享、举报和取消公开。
7. SSO 保持关闭，直到 nonce、重放、签名、绑定与新用户补偿场景均在目标环境验收。

## 门禁

```bash
npm test
npm run test:ui
npm run test:p0-ui
npx tsc --noEmit
npm run lint
npm run build
npm audit --omit=dev --audit-level=high
supabase db reset
npm run test:db
```

CI 会执行同一组检查。`test:ui` 需要 Playwright Chromium 系统依赖；`test:db` 需要已启动的本地 Supabase。
