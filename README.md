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
Failed segment saves retain the text on the current page and offer **重试保存**;
avoid reloading before that save succeeds. Successful saves return the database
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
