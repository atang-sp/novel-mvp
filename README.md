# AI 小说生成器 MVP

基于 Next.js 14、TypeScript、Supabase 和 Vercel AI SDK 的个人小说创作应用。
支持邮箱注册登录、小说设定、AI 流式创作、章节保存与阅读，以及个人小说管理。

## 本次进展

- 修复登录诊断与会话 Cookie 更新，记录 Supabase 的具体错误。
- 补齐数据库初始化脚本中的访问授权、RLS 策略及缓存刷新。
- 接通 OpenCode Go 流式生成，检查登录状态和小说归属。
- 每次生成独立章节，提供目录、翻页和刷新后章节定位。
- 完善“我的小说”：小说与章节统计、从头阅读、继续创作。
- 增加创建／生成／保存状态、等待时间、动画及保存失败重试。

详细验证记录和当前限制见 [PROGRESS.md](PROGRESS.md)。

## 本地运行

```bash
npm ci
cp .env.example .env.local
```

填写 `.env.local` 中的 Supabase URL、anon key 和 OpenCode Go API key。
在同一个 Supabase 项目的 SQL Editor 中执行 [database_schema.sql](database_schema.sql)，然后运行：

```bash
npm run dev
```

打开 http://localhost:3000。页面：`/login` 登录注册、`/stories` 个人小说库、
`/stories/new` 创建小说、`/stories/[id]?chapter=N` 章节阅读。

开发环境使用 Node.js 20；已安装的 Supabase SDK 提示后续版本将不再支持
Node.js 20，升级运行环境时请重新验证依赖兼容性。

## 检查

```bash
npm run lint
npx tsc --noEmit
npm run build
```

## Authentication and generation troubleshooting

Copy `.env.example` to `.env.local` and supply your Supabase URL, anon key,
and OpenCode Go API key. `OPENCODE_GO_BASE_URL` and `OPENCODE_GO_MODEL` can
be overridden for a Chat Completions compatible endpoint/model. The defaults
are `https://opencode.ai/zen/go/v1` and `deepseek-v4-flash`.
See the [OpenCode Go endpoints](https://opencode.ai/docs/go/#endpoints).

Auth failures now appear in the development server terminal as
`[auth.signup] <Supabase message> { code, status }` or `[auth.login] ...`.
Passwords and session tokens are not logged. The login page also displays the
message. If signup returns no session, it asks the user to check their email
instead of redirecting them into the authenticated area.

- `User already registered`: use **登录** with the existing account.
- `Email not confirmed`: confirm that account using its confirmation email;
  inspect its status under Supabase Authentication → Users. Do not assume that
  changing the project setting repaired an older account.
- Invalid credentials: verify the email/password and the selected Supabase project.
- A database/signup error: check Supabase Auth logs and any trigger on `auth.users`.

### Manual end-to-end check

1. Run `npm run dev`, open `/login`, and register or log in.
2. Confirm you reach `/stories`. Reload to check the session cookies persist.
3. Create a story with a title and premise. The reader should start generating once.
4. Wait until **创作第 N 章** is enabled, then reload. The generated text should remain.
5. Add an instruction and continue. Reload again to verify both segments and ordering.
6. Sign out and confirm `/stories` redirects to login. An unauthenticated POST to
   `/api/generate` should return 401.

The generation endpoint checks authentication and story ownership. Provider errors
appear as `[ai.generate]` in the server terminal and as a visible reader error.
Failed segment saves retain the text and offer **重试保存**. Drafts are checkpointed
in this browser and can be recovered after reloading when local storage is available. Successful saves return the database
segment ID. The reader blocks further generation while saving or awaiting a retry.

Validation: `npm run build` includes TypeScript and ESLint checks. Live verification
also requires an authenticated test account and the configured remote services;
a successful build alone does not verify database policies or persistence.

If Supabase returns `PGRST205` / “Could not find the table ... in the schema cache”,
check that `.env.local` points to the project containing your tables. In that
project's SQL Editor, inspect `public.stories` and `public.story_segments`.
Run `database_schema.sql` in that project to create missing tables, restore the
app's RLS policies, grant authenticated access, and reload the schema cache. It
can be rerun without deleting existing tables or data; existing table columns
must match the schema. If this does not resolve the error, check Data API schema
exposure and the server log for the authenticated request.

## Chapters and personal library

Each saved `story_segments` row is shown as one chapter, ordered by `sequence`.
Existing text is preserved; no database migration is needed. The reader displays
one chapter at a time, offers a chapter selector and previous/next controls, and
stores the selected sequence in `?chapter=N` so a reload returns to that chapter.
New generation always continues from the latest saved chapters, even when reading
an older chapter. The prompt requests exactly one new chapter per generation.

`/stories` is the signed-in user's library, with novel/chapter counts, update dates,
read-from-start links and continue-writing links. Empty novels can start their
first chapter from the library. Generation animations respect reduced-motion
preferences and indicate activity rather than an estimated completion percentage.

## 角色卡与开场模板

新建小说页提供 6 个通用开场，可一键填入标题、背景和第一章剧情，再自由编辑。
《学姐的规矩》《馆规》的角色卡来自本机对应《创作宝典》的“人物设定”章节，
原文保存在 `src/lib/character-presets.json`；没有导入整篇小说或其他章节。
可预览、加入或手动粘贴角色卡，新增开场是独立的灵感示例。

创建时将背景、角色卡原文和开场合成为 `stories.premise`，并把三个字段和模板 ID
分别保存在已有的 `stories.settings` JSONB 字段，无需数据库迁移。续写每章都携带
角色卡，并明确第一章开场不在后续章节重复。现有小说仍使用其原有设定。

## 快速创作与进阶创作

新建小说默认进入“快速创作”：F/M、M/M、F/F、M/F 四种角色组合（前者为更主动
的一方），搭配克制细腻、温柔治愈、拉扯张力、轻松日常四种风格，以及职场搭档、
旧识重逢、训练与成长三种开场，共 48 种组合。每组都有成年人物、标题、背景和开场，
无需手写大纲；可选填标题和偏好。最终设定由服务端按有效选项生成，选择元数据保存在
`stories.settings` 中，后续章节继续使用已保存的设定。

“进阶创作”独立提供 6 个开场、自定义设定和完整角色卡示例。两条路径分别保留表单
草稿，切换时不会清空或把另一模式的角色卡带入当前提交。无需额外数据库迁移。


## 分段输出、中断恢复与测试

- 使用 `@ai-sdk/openai-compatible` 调用 Chat Completions。DeepSeek 模型请求显式设置
  `thinking.type=disabled`，优先获得正文；其他模型不注入该参数。
- 默认短章 600–900 字，可选标准章 1200–1800 字。文字增量经 SSE 立即送达，
  段落之间空行；不等待整章完成，也不展示推理文本。
- 空正文、输出长度上限、上游错误和未正常结束的连接都不会被当成成功章节保存。
- 生成中可停止；中断后可“接着写本章”、复制正文或明确选择保存当前内容。
- 草稿按小说保存在当前浏览器的 localStorage；存储被禁用／清理或换设备时无法恢复。
  已保存章节仍在 Supabase 中。草稿只有收到完整结果或用户明确保存时才写入数据库。
- 每份草稿使用稳定的 UUID，保存重试遇到相同已保存内容时返回已有记录，避免重复插入。
  不同标签页各自创建的草稿仍可能使用相同章节序号，尚无跨标签页序号锁定。
- 服务端记录首段耗时、正文字符数、结束原因和 token 用量，不记录提示词或正文。
  每次生成最长 180 秒；超时后保留已经收到的内容。

```bash
npm test                       # SSE、异常结束、48 种预设与保存去重
npx playwright install --with-deps chromium
npm run test:ui                # 真实 reader/useCompletion，模拟 AI 和保存服务
```

浏览器测试覆盖首段先到、章节导航、截断／空响应、停止、刷新恢复、续写、部分保存、
丢失保存确认后的重试及移动端布局。它不替代真实账号下的 Supabase 端到端回归。
截图在 `.test-artifacts/`，不会提交。测试使用 Node.js 内置测试运行器和项目的 TypeScript。

实现参考：[DeepSeek thinking mode](https://api-docs.deepseek.com/guides/thinking_mode/)、
[AI SDK OpenAI-compatible provider](https://ai-sdk.dev/providers/openai-compatible-providers)。
