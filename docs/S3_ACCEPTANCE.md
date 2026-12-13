# S3 账号、AI 权限与隐私验收

日期：2026-12-13。范围：S3.1–S3.5。本文区分**已在本地完成**的验证和**必须在生产执行**的验收。

## 交付物

| 项 | 实现 | 证据 |
|---|---|---|
| S3.1 统一 AI 权限与预算 | `src/lib/ai-access.ts`；`ai_account_activated` / `ai_terms_accepted` / `ai_token_usage_since`；所有 AI 路由接入 | `tests/ai-access.test.cjs`、`tests/ai-request-guard.test.cjs` |
| S3.2 注册与邀请码解耦 | `20261213060000_decoupled_activation.sql`；`/activate`；注册表单去掉邀请码；无钱包不能建作品/生成 | `supabase/tests/activation.test.sql`（9 项） |
| S3.3 邮箱验证、防滥用、找回 | 注册/重发/登录/重置限流；`/forgot-password`；`/account/password`；`/auth/callback` 支持 code 与 token_hash | 本地通过；生产邮箱验证被 Supabase autoconfirm 阻塞 |
| S3.4 隐私与账号管理 | 隐私页、日志擦除、提示词快照 90 天清理、导出、退出所有设备、注销 | `tests/error-redaction.test.cjs`、`tests/admin-privacy.test.cjs` |
| S3.5 生产新用户全流程 | 本文生产清单 + 自动化门禁 | 待生产执行 |

## 本地验证结果

- `npm test`：585 通过，0 失败。
- `npx tsc --noEmit`、`npm run lint`、`npm run build`：通过。
- `npx supabase test db`：13 个文件、203 项通过。
- `npm run test:db:local`：通过（含新迁移加载）。
- 新增迁移已应用到本机隔离栈 `127.0.0.1:54322`，未操作远端项目。

## 生产前置配置

1. 应用迁移：`20261213050000_ai_access_guard.sql`、`20261213060000_decoupled_activation.sql`、`20261213070000_privacy_retention.sql`。
2. Supabase Auth → Email：开启 Confirm email，配置 SMTP；将生产域名加入 Site URL 与 Redirect URLs，至少包含 `https://<domain>/auth/callback`。
3. Vercel/服务端环境变量：
   - 必需：`NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY`、`SUPABASE_SERVICE_ROLE_KEY`、`OPENCODE_GO_API_KEY`、`ADMIN_USER_IDS`。
   - 建议：`RATE_LIMIT_HASH_SECRET`、`REPORT_HASH_SECRET`、`NEXT_PUBLIC_SITE_URL`。
   - 预算：`AI_USER_DAILY_REQUESTS`（默认 400）、`AI_GLOBAL_DAILY_REQUESTS`（默认 10000）、`AI_GLOBAL_DAILY_TOKEN_BUDGET`（默认 0 关闭；设置后按近 24 小时生成 token 熔断）。
4. 准备一个未使用的邀请码，供新用户验收；记录 `initial_credits`。

## 生产新用户全流程（逐跳记录）

用无痕窗口和专用邮箱执行，记录每一步的时间、URL、截图和数据库结果。

1. 打开试读链接 `https://<domain>/zh/read/<story-id>` → 确认成年 → 连续读到第三段；确认未登录也能读，`/api/share/<id>/chapters` 在确认前为 403。
2. 点击「我也想写」→ 进入登录/注册 → 注册页不再出现邀请码输入框，只需邮箱、密码和成年确认。
3. 提交注册 → 若开启邮箱确认，应出现「查收邮件」提示；登录在验证前应返回邮箱未验证。点击重发，确认收到新邮件。
4. 打开验证邮件 → 回到 `/auth/callback` → 进入 `/zh/stories`；账号页显示「待激活」。
5. 进入 `/zh/stories/new` → 被引导到 `/zh/activate`；直接调用 `/api/stories` 或 `/api/generate` 应返回 403 `INVITE_REQUIRED`。
6. 输入第 4 步准备的邀请码 → 激活成功 → 回到新建作品。数据库应满足：
   - `user_balances.credits = initial_credits`
   - `invite_redemptions` 恰好 1 行
   - `credit_transactions` 中 `source='invite'` 恰好 1 行
   - `invitation_codes.used_count` 增加 1
7. 创建作品并生成一次 → 成功扣点；用错误邀请码重复激活应失败且不改变钱包。
8. 访问 `/zh/account`：修改密码 → 用新密码重新登录；退出所有设备 → 其他会话失效；导出 JSON → 文件包含作品、章节、草稿、设定、余额与交易。
9. 访问 `/zh/privacy`：确认政策可见，且明确管理员不能读取未公开正文。
10. 用测试账号执行注销（输入 `DELETE`）→ 再登录应失败；数据库中该用户的 `stories`、`story_segments`、`story_drafts`、`user_balances` 均无残留。
11. 检查 `app_error_logs`：人为触发一次带长文本的错误，确认 `message` 被截断、`details` 中 prompt/content 类字段为 `[REDACTED]`。
12. 管理员账号打开 `/zh/admin/users/<userId>`：只能看到作品标题/公开状态/时间，不能看到正文、草稿或提示词；`/zh/admin/generation-diagnostics` 不展示提示词正文。

## 回滚

- Web 可先回滚到上一版本；S3 迁移均为增量，保留数据库对象不会破坏旧代码。
- 邀请码触发器在旧版 Web 下仍兼容 signup metadata；若要完全回退注册解耦，可临时恢复旧的 `initialize_registered_user` 函数体，但不要删除已激活用户的钱包和兑换记录。
- 关闭预算熔断：清空 `AI_GLOBAL_DAILY_TOKEN_BUDGET` 或设为 0；请求上限通过环境变量调整并重新部署。


## 生产验证记录（2026-12-13）

部署 SHA `00dd27c`，Release `web-v1.7.80`。生产迁移 `20261213050000`、`20261213060000`、`20261213070000`、`20261213080000` 均已应用。

| 步骤 | 结果 | 证据 |
|---|---|---|
| 匿名试读 | 通过 | 公开作品《听潮邮局》；成年确认后读取首段并继续 |
| 注册 | 通过 | 无邀请码创建账号，进入 `/zh/stories` |
| 邮箱验证 | **阻塞** | 生产 Supabase Auth 自动确认邮箱：`email_confirmed_at` 立即写入、`confirmation_sent_at` 为空，未发送验证邮件。需开启 Confirm email 后重跑 |
| 未激活闸门 | 通过 | `/zh/stories/new` 重定向到 `/zh/activate`；API 未激活返回 `INVITE_REQUIRED` |
| 邀请码激活 | 通过 | 钱包 20 点；`invite_redemptions=1`；`used_count=1`；`source='invite'` 账本 1 条 |
| 生成第一章 | 通过 | `generation_requests.status=succeeded`；`deepseek-v4.1-flash`；prompt 2113 / completion 3713 tokens |
| 修改密码 | 通过 | 新密码在新会话登录成功 |
| 导出数据 | 通过 | `/api/account/export` HTTP 200；stories 1、drafts 1 |
| 注销账号 | 通过 | Auth 用户删除；旧会话导出返回 401；测试用户与邀请码已清理 |

验证中发现并修复：已激活账号注销被 `credit_transactions` 不可变触发器阻塞，返回 500 `credit ledger is immutable`。修复见 PR #128 / 迁移 `20261213080000_account_deletion_ledger.sql`，管理员单个与批量删除复用同一账本清理路径。

**仍需生产配置**：Supabase Auth → Email → Confirm email 开启并配置 SMTP；允许回调 `https://novel-mvp.vercel.app/auth/callback`。开启后用新邮箱重跑注册与验证邮件两步。
