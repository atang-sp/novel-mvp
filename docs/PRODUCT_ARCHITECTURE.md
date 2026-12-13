# 安全架构

## 信任边界

- 浏览器只持有 Supabase anon key。Service Role 只通过 `src/lib/supabase-admin.ts` 在服务端按需创建。
- 用户身份来自 `supabase.auth.getUser()`；管理员只由 `ADMIN_USER_IDS` 中的 UUID 判定。
- AI Key 只来自服务端环境变量。数据库只保存非敏感的 `ACTIVE_AI_PROVIDER`。
- 所有用户表启用 RLS；匿名角色不能直读故事、章节、邀请码、Lorebook、额度或配置。

## 账号生命周期与额度

生产环境暂时关闭邮箱注册，新用户只能通过窈歌家园 SSO 创建；预览和本地仍可用邮箱注册测试。SSO 新用户由 Admin API 以 `email_confirm: true` 创建，不需要验证邮件。邀请码在首次写作前通过 `/activate` 激活；SSO 开通用户由临时邀请码建钱包并发放初始额度。`redeem_invitation_code` 在事务内锁定邀请码、钱包和用户，完成使用次数、钱包、兑换记录与账本；重复提交幂等返回。旧客户端仍可在 signup metadata 里携带 `invite_code`，触发器会按同一原子路径兑换。没有钱包的账号可以阅读，但不能创建作品或调用 AI。

所有 AI 路由先经过 `checkAiAccess`：账号必须已激活、已接受成人条款，并同时受每用户每日、全局每日请求上限和可选的全局 token 熔断约束。限额由 `AI_USER_DAILY_REQUESTS`、`AI_GLOBAL_DAILY_REQUESTS`、`AI_GLOBAL_DAILY_TOKEN_BUDGET` 配置；检查失败一律 fail closed。生成接口随后使用客户端生成的 UUID `requestId` 调用可信预留 RPC；数据库锁定钱包并保证每个请求只扣一次。模型调用只能由 Service Role 结算：有输出收费，零输出退款，失败退款进入补偿扫描。

抽卡通过 `/api/gacha/start` 传入 `onDemand: true`，由 `reserve_gacha_round` 预留整轮 1 点，创建三个方向固定的请求。第一条承担预留，另外两条为 0 点。首次只生成第一版，十分钟内可依次免费重抽两次。生成路由校验批次、用户、作品、请求和方向，服务端对去掉请求编号与方向的生成参数计算摘要。`claim_gacha_candidate` 在批次锁内检查摘要、时限和并发状态。

关闭面板时中止在途请求并结清未启动项，遗留任务由原有补偿扫描处理。只要有一个版本产出正文，整轮收 1 点，包括中途停止或放弃。全部无正文时，最后一个结算的请求向原预留编号退 1 点。单个子请求的 `refunded` 状态只表示该项无输出，整轮资金变动以 `credit_transactions` 为准。未传 `onDemand` 的旧客户端仍按原逻辑预留 3 点、分别结算。

## 数据与后台任务

章节 `(story_id, sequence)` 唯一。保存章节的数据库触发器创建唯一 memory job。Cron worker 使用 `FOR UPDATE SKIP LOCKED` 领取任务，且只领取故事 `last_memory_sequence + 1` 的章节。大纲、标题和 Lorebook 全部成功后才把任务标记为 succeeded；最多重试 5 次。

云草稿通过 `save_story_draft` 做 revision compare-and-swap。浏览器始终同步写 localStorage，云端冲突不会覆盖本地正文。

## 隐私红线与账号管理

- 管理员界面只能读取账号和作品元数据（标题、公开状态、时间）；`src/app/[locale]/admin/users/[userId]/page.tsx` 与诊断读取不得 select 未公开正文、草稿或提示词快照，`tests/admin-privacy.test.cjs` 锁定这条规则。
- `app_error_logs` 写入前会递归擦除正文/提示词类字段，并截断超长文本；`generation_prompt_snapshots` 仅作者可读，90 天后由 cron 清理。
- 作者可在 `/privacy` 查看政策，在账号页修改密码、退出所有设备、导出 JSON 数据或注销账号。注销会级联删除作品、章节、草稿、设定、额度和交易记录。

## 邮箱验证与密码找回

邮箱注册、重发验证、登录和密码重置都有基于 IP/邮箱哈希的数据库限流；`EMAIL_SIGNUP_ENABLED=false` 会同时隐藏注册界面并在 server action 拒绝注册。验证与重置邮件通过 `/auth/callback` 建立会话；回调同时支持 PKCE `code` 和 `token_hash`。重置链接只进入 `/account/password`，不设置或回显明文密码。生产环境需要在 Supabase Auth 中开启邮箱确认并配置 SMTP 与允许的跳转地址。

## 公开分享与 SSO

公开故事要求成人、虚构与同意边界确认，并单独填写 `public_summary`。18+ Cookie 确认之前，分享页不查询章节。确认后由服务端 Service Role 只取标题、公开简介和正文安全字段；底层表仍不授予 anon。

Discourse SSO 默认关闭。启用后的身份键是 `(provider, external_id)`，回调验证签名和 Cookie nonce，并用一次性 magic-link token 建立 Supabase Session。邮箱相同但尚未映射时必须先登录原账号，在连接页显式确认；流程不会设置或重置密码。
