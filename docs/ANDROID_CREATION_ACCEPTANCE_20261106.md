# Android 创作闭环验收（2026-11-06）

本轮使用 USB 连接的 Redmi K30 5G、手机现有登录会话及已安装的内部 APK，访问 `https://novel-mvp.vercel.app`。没有重新构建或更换 APK，不能把本记录当作最新依赖补丁的真机验收。工作区来源提交为 `7a88d15`。

## 结果

完整闭环尚未通过。真机已成功新建私有作品，但第一章生成因上游 API Key 过期而失败；评审、正式保存、记忆更新和下一章均未执行。

### 已验证及修复

- 初始余额为 5 点。手机新建作品失败，保留原请求并显示重试入口。Vercel 日志记录 PostgreSQL `42501: permission denied for table stories`。
- 对照公开 `/api/client-config` 确认生产 Supabase 为 `hwsrthsfgmmpqsgrzsnq`。只读核验确认 `authenticated` 缺少 `stories.id` 的 INSERT 权限，迁移 `20261007152000` 未执行。
- 在用户要求继续后，执行仓库现有 `20261007152000_allow_client_story_ids.sql`，并在同一事务记录迁移历史。该迁移只授予 `authenticated` 对 `stories.id` 的 INSERT 权限。复核 ID UPDATE 仍禁止、anon INSERT 仍禁止、RLS 仍开启。
- 迁移前后用户、作品、外部身份数量均为 6、12、1；随后手机重试原建书请求成功，仅新增一部 `CreationLoop-20261106`，保持私有。作品设定是非色情档案悬疑，用于验证基础链路。
- 手机显式启动第一章生成。CDN 记录 `POST /api/generate` 为 HTTP 200 流响应，但手机没有收到正文，提示生成中断。不能把 HTTP 200 当作生成成功。
- 数据库将该请求结算为 `refunded`、`output_started=false`、`error_code=provider_error`。账本包含一次 `generation_reserve=-1` 和一次 `generation_refund=+1`，余额恢复为 5。
- 手机点击“Retry same request (no duplicate charge)”后显示已处理提示；数据库仍仅有一个生成请求，没有重复扣费或新增章节。
- 生产记忆 Cron 存在有效调度，两个 worker Vault secret 名称存在。这只是配置检查，不代表实际记忆任务运行成功。
- 移动端 lint 和 TypeScript 检查通过。

### 阻塞原因

使用生产环境中可读取的 OpenCode 配置，对同一固定模型 `deepseek-v4.1-flash` 发起一次最小 `OK` 连通性请求，返回 HTTP 401，错误代码为 `api_key_expired`。提供方明确表示需在 OpenCode Console 新建 API Key，重新登录不会续期。该诊断不调用应用额度预留接口；没有成功的模型输出，也未推算提供方费用。

需要替换生产环境变量 `OPENCODE_GO_API_KEY`，让新凭据在应用部署中生效，再由手机显式发起新的生成请求。旧请求已经退款并终结，不能用旧 requestId 重新生成。

## 诊断操作与证据边界

一次 `vercel env run` 诊断命令意外创建了独立 Vercel 项目 `provider-health`；随后已删除该项目。复核小说主应用仍指向原部署 `dpl_Axwxi8k4oveKMh7p1Xs2s9kL2Qrj`，没有部署主应用新版本。

最小模型诊断随后通过本机 Node 直接运行。临时拉取的生产环境文件在诊断后已删除，未写入版本控制。原始采证和辅助脚本位于被 git 忽略的 `.test-artifacts/creation-loop/`，包含迁移核验、上游错误、数据库账本和真机 UI 状态；本记录不包含账号邮箱、密码或密钥。

测试作品及其未提交草稿保留，便于凭据修复后继续。未更改已有作品、未绕过评审、未伪造章节保存或记忆成功。
