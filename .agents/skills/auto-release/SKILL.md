---
name: auto-release-workflow
description: >-
  当用户说"请部署"、"请发版"、"部署"、"发版"、"发布"、"上线"、"总结进展并提交"、
  "合并 MR/PR"，或英文 deploy / release / ship / publish / merge PR / summarize
  progress / auto-release 时使用此技能，执行本仓库（novel-mvp）端到端的总结、
  本地门禁、分支提交、PR 创建与自审、CI 等待、MR 合并、数据库迁移、打 Tag、
  GitHub Release 与 Vercel 生产部署验证。
---

# Novel-MVP 发版与部署工作流

针对 `novel-mvp`（Next.js Web + Supabase PostgreSQL + Expo/Android）的标准化发布流程。全流程严格使用 UTF-8 编码与非交互参数（`CI=true`）。

## 1. 盘点变更与总结进展

1. 运行只读预检脚本收集当前分支、改动范围、未跟踪文件、最新 Tag 与本机工具状态：
   ```bash
   bash .agents/skills/auto-release/scripts/release-preflight.sh
   ```
   脚本源码见 [release-preflight.sh](./scripts/release-preflight.sh)。
2. 明确区分：
   - **本次任务相关文件**（要提交上线）与 **无关的未跟踪文件/草稿**（如 `.env.local`、临时报告、测试产物，禁止纳入提交）。
   - 变更范围是否包含 **数据库迁移**（`HAS_DB_MIGRATIONS=yes`）与 **移动端代码**（`HAS_MOBILE_CHANGES=yes`）。
3. 整理简明的中文进展摘要，说明改动模块、原因与影响面。

## 2. 本地质量门禁

提交前必须在本地通过以下检查（任一失败则先修复，不得跳过）：

- **必跑基础门禁**：
  ```bash
  npx tsc --noEmit
  npm run lint
  npm test
  npm run build
  ```
- **若 `HAS_DB_MIGRATIONS=yes`**：
  - 确认新增迁移文件已按顺序注册在 `scripts/local-serial-db.cjs` 中。
  - 执行本地 PostgreSQL 全量迁移 + pgTAP 校验：
    ```bash
    npm run test:db:local
    ```
- **若 `HAS_MOBILE_CHANGES=yes`**：
  ```bash
  npm run lint:mobile
  npm run typecheck:mobile
  node --test tests/mobile-webview.test.cjs
  ```

## 3. 建分支与精确暂存提交

1. 若当前在 `main`，创建语义化分支（勿直接提交到 `main`）：
   ```bash
   git checkout -b <fix|feat|chore>/<short-slug>
   ```
2. **禁止盲目执行 `git add .`**。必须显式列出本次任务相关的文件路径进行暂存，避免误传 `.env.local`、`.test-artifacts/` 或无关未跟踪文件：
   ```bash
   git add <file1> <file2> ...
   git status --short
   ```
3. 使用 Conventional Commits 提交（UTF-8）：
   ```bash
   git commit -m "<fix|feat|chore>: <concise summary>"
   ```

## 4. 推送并创建 PR / MR

1. 推送分支到远端：
   ```bash
   git push -u origin HEAD
   ```
2. 使用 `gh` 创建 Pull Request（标题简明，正文写清变更摘要、DB 迁移说明、是否需要更新 Android APK 及本地测试结果）：
   ```bash
   gh pr create --title "<fix|feat|chore>: <summary>" --body "$(cat <<'EOF'
   ## 变更摘要
   - ...

   ## 影响范围
   - Web 服务端 / 前端：是 / 否
   - Supabase 数据库迁移：无 / 有（列出文件名）
   - Android APK 更新：无需更新 / 需要更新

   ## 本地验证
   - `npx tsc --noEmit` / `npm run lint` / `npm test` / `npm run build`
   - （如有迁移）`npm run test:db:local`
   EOF
   )"
   ```
   *(若 `gh` 未安装或未登录，输出 `git push` 返回的 PR 创建链接并停止，提示用户处理。)*

## 5. 自审与等待 CI 门禁

1. 检查 PR Diff，确认无多余文件、无硬编码密钥、无逻辑漏洞、数据库迁移具备向后兼容性：
   ```bash
   gh pr diff
   ```
2. 若发现问题，在当前分支修改、重新通过本地测试、精确暂存提交并 `git push`，直至自审无问题。
3. 等待 `.github/workflows/ci.yml`（包含 `build-and-reader-ui`、`unit-tests (1/2/3)`、`ui-flows`、`supabase-db`、`mobile`）全部通过：
   ```bash
   gh pr checks --watch
   ```
4. **门禁规则**：任何 CI 检查未通过或仍在进行时，**严禁合并**。

## 6. 合并 MR 并同步主干

1. 使用 GitHub CLI 合并 PR 并清理远端分支：
   ```bash
   gh pr merge --merge --delete-branch
   ```
2. 切回 `main` 并拉取最新主干：
   ```bash
   git checkout main
   git pull origin main
   ```
3. （可选复核）确认主干 CI 门禁状态：
   ```bash
   bash scripts/check-ci-gate.sh
   ```

## 7. 推送生产数据库迁移（仅当 `HAS_DB_MIGRATIONS=yes`）

> 原则：**先推数据库迁移，再完成切流/发版**，避免新版本代码访问尚未生效的表结构或 RPC。

1. 确认 `supabase/.temp/project-ref` 已关联目标项目，并以非交互模式推送迁移：
   ```bash
   CI=true npx supabase db push --yes
   ```
2. 核验远端迁移台账是否已全部对齐：
   ```bash
   CI=true npx supabase migration list
   ```
3. **失败处理**：如果本机未登录 Supabase CLI、缺少数据库密码/Token 或推送报错，**立即停止并向用户报告失败原因及手工执行命令**，绝不可假装迁移成功并继续发版。

## 8. 打 Tag、发 GitHub Release 与生产部署验证

### 8.1 打 Tag（严格区分 Web 与 Android APK）

- **纯 Web / 服务端 / 数据库更新**：基于 `release-preflight.sh` 给出的 `SUGGESTED_NEXT_WEB_TAG`（`web-v1.7.x` 递增补丁号）。
  - **严禁对纯 Web 更新打 `v*` 标签**，否则会误触 `.github/workflows/build-apk.yml` 的 PN51 Android APK 构建。
- **需要同时发布 Android APK**（仅在明确发布移动端包时）：按最新 `v*` 标签递增版本号。

创建并推送附注 Tag：
```bash
git tag -a <tag> -m "Release <tag>: <中文简明摘要>"
git push origin <tag>
```

### 8.2 发布 GitHub Release

保持与仓库历史一致的中文 Release 风格（标题：`窈歌 AI Web · <中文简明摘要>`，正文包含用户可读更新说明、DB 迁移声明、是否需更新 Android 安装包，以及 `MR #<num>` 链接）：
```bash
gh release create <tag> \
  --title "窈歌 AI Web · <中文简明摘要>" \
  --notes "$(cat <<'EOF'
<面向作者/用户的更新说明>

本次为 Web 服务端更新，<无数据库迁移 / 已应用数据库迁移：...> ，无需更新 Android 安装包。

MR #<pr-number> https://github.com/atang-sp/novel-mvp/pull/<pr-number>
EOF
)"
```

### 8.3 Vercel 生产部署确认与冒烟检查

1. 仓库已关联 `.vercel/project.json`（项目 `novel-mvp`）。确认 `main` 合并后触发的 Vercel 生产部署已就绪；若项目未开启自动部署或需手动触发且本机 Vercel CLI 已登录，可执行：
   ```bash
   CI=true npx vercel --prod --yes
   ```
   *(若本机未登录或未配置自动部署回执，明确告知用户需要在 Vercel 控制台确认部署状态。)*
2. 对生产站点做非破坏性可达性检查：
   ```bash
   curl -fsSIL https://novel-mvp.vercel.app
   ```
3. **输出最终发版回执**，必须逐项列出实际观测结果：
   - PR 编号与链接
   - 合并后 `main` Commit SHA
   - Tag 名称与 GitHub Release 链接
   - 数据库迁移执行与校验结果（或无需迁移）
   - Vercel 生产部署与冒烟检查结果
