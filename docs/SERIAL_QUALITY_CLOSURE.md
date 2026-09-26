# 连载小说质量闭环：部署前实现与验证记录

本文保留 2026-09-25 的样稿演练记录，并记录 2026-09-26 的 v0.9 收敛实现和 staging 核验。生产迁移、应用发布与 Discourse SSO 启用不在本轮范围内。

## 当前状态

v0.9 代码已补齐英文连续性规则、章节计划自动补写、评审计划证据、评审/精修限流与并发租约、旧故事重建唤醒和私有分享读取顺序。新的迁移 `20260926100000_ai_controls_and_chapter_plans` 已应用到用户确认的 staging 项目 `hwsrthsfgmmpqsgrzsnq`；迁移台账为 15 项，最新版本正确，表/RPC、service-role 权限、PostgREST schema、Auth health 和 cron 配置均已核验。cron 为每 5 分钟一次，最近 24 小时 288 次记录均成功；Vault 中已配置 worker URL 与密钥。其 URL 指向 `novel-mvp.vercel.app`，未确认该站点与此 staging 项目绑定。staging 数据库事务内的租约竞争、释放和过期回收 smoke test 通过，事务已回滚。

本轮在本地运行本次 Next 代码、连接 staging Auth/PostgREST，并手动调用 staging worker 路由完成了核心 API 旅程：Auth 注册、生成、带计划证据评审、Data API 保存、记忆提交；注入视角冲突后 worker 将任务放入退避重试，局部替换后重评并重新提交成功；又验证私有分享返回 404、公开页年龄门、年龄确认、公开阅读、举报和分享关闭/重开。共发起 5 次模型请求。应用代码没有部署到托管环境；Vault worker URL 指向哪个 Vercel/Supabase 环境仍未确认，所以托管 cron 尚未证明执行本轮代码。

浏览器登录自动化因运行环境缺少 `libnspr4.so` 无法启动；Auth 注册通过 staging Auth API 完成，测试故事由 service role 创建，分享切换通过认证 Data API 完成，未覆盖登录/建故事 UI 与分享切换 server action。清理时发现不可变 `credit_transactions` 与生成请求的外键阻止删除测试账号/故事；为保留账本完整性，没有绕过该约束。测试账号已封禁并改为不可投递的 `.invalid` 地址；故事已设为私有并清除正文、评审凭据、记忆快照、任务及举报；临时邀请码已禁用。留下的仅有匿名化账号/故事壳及两条不可变账本记录。Discourse SSO 保持关闭；生产数据库和生产应用未触碰。两个本机辅助脚本仍为未跟踪文件，没有纳入版本管理。

## 生成流程前后

| 环节 | 原流程 | 当前流程 |
| --- | --- | --- |
| 章节计划 | 每章复用同一三阶段情节 | 新故事持久保存五个不同目标；试跑仅首章分阶段，后续章节按独有计划生成 |
| 全书记忆 | 试跑覆盖旧记忆；中文记忆提示忽略旧大纲与旧卡 | 提取本章事实增量，按稳定键合并；旧事实保留；新增事实、身份、日期和承诺须附正文证据 |
| 评审 | 单章自评分数可直接通过；失败时返回可保存 | 分列文笔、连续性、剧情推进；证据不足、解析失败或超时显示“未完成评审”；确定性冲突阻断保存；阅读页一键质检并保存，评审结果绑定当前正文 |
| 修改 | 整章重写 | 试跑只替换唯一定位的问题片段，随后重新评审与抽取；已保存章节局部改写先评审，再重建后续记忆 |
| 交付 | 试跑 Markdown 与阅读页脱节 | 仅五章全书审查通过后可由管理员导入为私有故事；作者仍须通过现有 18+ 与同意确认自行公开 |

已公开故事若被局部改写，数据库事务先关闭公开状态、重置受影响章节及后续记忆任务。新增章节也会在插入事务中关闭公开状态；分享页现在先确认故事仍公开，再读取章节，并对有全书状态的故事复查记忆进度。复核完成后作者才可重新开启分享。局部改写在数据库中存储已评审的去首尾空白正文，使内容与评审凭据使用相同字节；修改第二章及以后时保留此前章节的大纲摘要，丢弃从修改章开始的旧摘要。阅读页已移除“跳过记忆提取”的无效保存入口；未完成评审不会保存，正文改变或评审凭据过期时会重新质检。数据库迁移还约束直接 Data API 写入：作者不能直接改全书状态、最后记忆章节或受保护设定卡，章节插入须有匹配正文的评审凭据。设定集界面不把 worker 管理的连续性档案呈现为可编辑卡片。

## 改动文件

- 共享状态与质量判断：`src/lib/serial-continuity.ts`、`src/lib/eval-judge.ts`、`src/lib/chapter-planning.ts`、`src/lib/ai-request-guard.ts`、`src/lib/prompts/zh.ts`。
- 试跑、局部复评和私有导入：`scripts/generate_serial.ts`、`scripts/revise_serial_trial.ts`、`scripts/import_serial_trial.ts`、`.gitignore`。
- 临时数据库运行验证：`scripts/verify_serial_db_local.cjs`、`package.json`、`package-lock.json`。
- 正式生成、评审和记忆：`src/app/api/generate/route.ts`、`src/app/api/generate/stage/route.ts`、`src/app/api/evaluate/route.ts`、`src/app/api/refine/route.ts`、`src/app/api/memory/route.ts`、`src/app/api/internal/memory-jobs/route.ts`。
- 故事与分享界面：`src/app/[locale]/stories/new/actions.ts`、`src/app/[locale]/stories/[id]/actions.ts`、`src/app/[locale]/stories/[id]/ReaderClient.tsx`、`src/app/[locale]/stories/[id]/CriticPanel.tsx`、`src/app/[locale]/stories/[id]/LorebookPanel.tsx`、`src/app/[locale]/share/[id]/page.tsx`。
- 数据库：前述连载迁移及 `supabase/migrations/20260926100000_ai_controls_and_chapter_plans.sql`；新迁移已应用到 staging，不涉及生产。
- 回归：除既有覆盖外，新增 `tests/chapter-planning.test.cjs`、`tests/ai-request-guard.test.cjs`、`tests/ai-api-guard.test.cjs` 和 `supabase/tests/ai-controls.test.sql`。`count_chars.py` 与 `generate_novel.py` 仅保留为本机未跟踪辅助脚本，不纳入版本管理。

## 样稿回归与演练

- `serial_output_trial_5ch.md` 按章节标题解析为 5 章。全书审查发现第 3–5 章人称切换、第 4 章“周六/明天周一”矛盾，以及第 5 章未有可验证的局部目标兑现证据。
- 测试还覆盖旧事实不因新提取遗漏而消失、角色身份冲突、逾期承诺、评审服务失败不能通过，以及有正文证据的合法五章局部弧可以通过。新故事从引言正文推断叙述人称，忽略人物对白中的“我”，并识别“我抬头”一类先前漏掉的第一人称开篇。同一角色 ID 改写规范姓名会阻断，有正文依据的新别名可通过；已兑现承诺的原有兑现证据不可被后续章节覆盖，重复提及同一兑现证据则保持原样。对相邻章节明确写出“今天是周六”及“第二天……周一”的矛盾也会阻断，次日周日则通过。长引言之后的“今天是周六/明天周一”仍会阻断；若章节已推进到周日，“明天周一”可通过。证据必须匹配正文的唯一连续字串；仅标点差异会映射回正文原句，改写或多处匹配仍被拒绝。
- 受控真实生成：先运行 `npx tsx scripts/generate_serial.ts --chapters 1`，随后以 `--resume` 续跑至第五章；累计 48 次模型调用。前四章通过自动抽取。第五章正文评审通过，但自动抽取两次超时、后续三次返回了错误引文、非法到期章或改写旧身份。保留最后一次模型原始增量，编辑只删改无法证实的条目，保留可核对的事实、三十一台设备处理兑现、下周交人事部的新承诺与第六章计划。修正文件以正文和前情状态 SHA-256 绑定，`--editor-delta serial_quality_editor_delta.json` 仍经过共享合并器和全书复核；manifest 的 `editorialCorrections` 明确记录人工介入。当前 manifest 为 `complete`，并不代表第五章自动抽取成功。
- 随后的人工复核发现第二章将同日下午审计写成“明天”。`npx tsx scripts/revise_serial_trial.ts --patch-file serial_quality_patch.json` 只替换该句，并校正后续快照中的对应时间线证据。写回前检查全部快照和五章正文，修改章重新交给模型评审；得分 100 且到期承诺证据齐全。后续增加改动片段的事实重抽取与持久快照对照，模型再次提取到 `tomorrow_audit_huawei` 的新时间及原句，合并器验证无冲突。首次核验把先前已兑现的承诺误算为逾期；现在将现有快照中有正文证据的兑现项带入核验后重新通过。评审与抽取记录均绑定正文及前情 SHA-256；累计模型调用 50 次。分数不是唯一通过依据。
- 对获批章节再查明模型漏掉了一项“明天早上七点交表”的明确约定。共享状态合并现会从正文引号内的明确约定补全此项，定为下章到期；本地试跑状态已经按该确定性规则补齐。后续章节必须验证两项约定均兑现。
- 试跑脚本调用模型提供方，不调用应用的 `reserve_generation`，因此应用故事额度没有被扣减。模型提供方的剩余调用额度无法从当前接口读取，未作数值推断。
- 当前受控演练的 manifest 记录 50 次请求、264657 输入 token、283632 输出 token；这些是提供方返回的累计用量，包含失败前已完成的请求，不代表剩余额度。

## 验证命令

- `npm test`：本轮 122 项通过，0 失败；新增回归覆盖英文/中文人称和星期、英文明确承诺、计划自动补写失败与并发竞态、计划证据真实性、限流/并发租约、缺计划不扣额度、分享边界及 worker 连续唤醒。
- `npm run test:ui`：浏览器夹具验证逐段生成、局部正文保存、幂等重试、未完成评审阻断保存、评审凭据失效后重新质检，以及移动端布局；夹具模型与持久化不是远端服务。
- `npm run test:p0-ui`：创建流程、分阶段恢复、选区操作、设定卡固定和余额更新夹具通过。
- `npm run lint`：通过，0 警告。
- `npx tsc --noEmit --pretty false`：通过。
- `npm run build`：通过。
- `git diff --check`：通过。
- `npm run test:db:local`：13 个适用迁移在临时 PGlite PostgreSQL 中执行；既有 pgTAP 12/12、新增 AI 控制 pgTAP 12/12 通过，并验证章节计划持久化/不可覆盖及租约竞争、释放、过期回收。其余运行路径覆盖评审凭据、私有导入、记忆提交、局部修改和旧故事重建。此本地测试用轻量 `auth` 与 `cron` 桩，不覆盖托管 worker 的模型调用。
- `node scripts/verify_serial_db_local.cjs --trial-artifact`：使用已完成的真实五章新稿和六份记忆快照在临时数据库执行私有导入，检查五章、六快照、无重复记忆任务、不扣额度、作者可开启分享；随后在临时副本执行已评审局部修改，验证自动关闭分享与重建排队。运行时发现并修复了 `replace_story_segment` 中两处 `segment_id` 的 PL/pgSQL 歧义，以及受保护连续性卡令章节改写事务失败的问题；修复后复跑通过。真实远端没有导入。
- `npx tsx scripts/revise_serial_trial.ts --patch-file serial_quality_patch.json --reextract-existing --use-recorded-extraction`：复用已绑定 SHA-256 的第 2 章原评审与新模型事实抽取，验证改动时间线、全部快照和五章全书复核，返回 `bookAudit: passed`、`modelCalls: 50`。新修改默认重新调用评审和事实抽取；失败状态可按同一补丁重试。
- `npx tsx scripts/import_serial_trial.ts --owner-id 00000000-0000-4000-8000-000000000001 --dry-run`：在未完成时正确拒绝；局部复评与五章复核后返回 `{"valid":true,"chapters":5,"title":"迟到的反省","visibility":"private","editorialCorrections":2}`。该检查不连接数据库。此前入口的顶层 `await` 与项目 CommonJS `tsx` 不兼容，已修复。
- staging 迁移通过 Supabase Management API 的事务提交并同步写入迁移台账；普通 CLI 直连 PostgreSQL 的 migration list 探测因网络连接失败，不能作为 staging 状态证据。提交后远端 catalog、RPC 签名/权限和 PostgREST OpenAPI 均已复核。Auth health 返回 200；worker URL 无授权请求返回 401。租约竞争 smoke test 在事务内回滚，没有保留租约记录。
- `supabase test db`：未运行。临时 PGlite 测试覆盖了 SQL 函数和触发器执行，但与托管 PostgreSQL、Auth、worker 运行时仍不同。

## 私有导入操作

完成五章试跑后，先检查 `serial_quality_manifest.json` 为 `complete` 且状态的 `localArc.resolvedBy` 有真实正文证据。应用数据库迁移后，由管理员对指定已完成成人条款和账号初始化的用户运行：

```bash
npx tsx scripts/import_serial_trial.ts --owner-id <account-uuid> --dry-run
npx tsx scripts/import_serial_trial.ts --owner-id <account-uuid>
```

导入 RPC 在单个数据库事务中建立 `is_public=false` 的故事和五章内容，并清理自动排队的重复记忆任务。它只授权 service role，不修改余额。作者随后在现有故事页填写简介并确认成年人与同意边界，才可自行开启 `/share/<story-id>`。分享页在加载正文前仍要求 18+ 确认，并保持 `noindex`。

## 尚未验证与待处理

| 完成条件 | 当前证据 | 判定 |
| --- | --- | --- |
| 1. 持久全书状态、章节计划与 AI 请求保护 | PGlite 与 staging 真实数据库验证原子计划持久化、租约竞争/释放/过期和 service-role 权限；staging 生成和评审读取计划成功 | 本地和 staging DB/API 通过；尚未部署托管应用 |
| 2. 记忆 worker 连续处理与失败重试 | staging 第 1 章记忆提交成功；确定性连续性冲突进入退避 `retry`；局部替换后任务提交成功 | 手动调用本地代码连接 staging 通过；托管 cron 的目标环境未确认 |
| 3. 评审计划兑现门禁 | staging 模型评审返回有效 `planEvidence` 并写入匹配正文的评审凭据；伪造/缺失证据由本地回归拒绝 | staging API 与离线回归通过 |
| 4. 局部修改、公开状态与年龄确认/举报 | staging 认证 RPC 改写成功，公开/私有路由状态、年龄确认和举报均实测；所有测试正文和举报已清除 | staging 本地代码旅程通过；登录与切换分享的 UI server action 未覆盖 |
| 5. 完整用户旅程 | Auth 注册、生成、评审、保存、记忆、失败重试、编辑、分享关闭/重开、年龄门和举报已串联 | API/数据库旅程通过；未部署代码、未验证托管 worker URL 与 Vercel 环境绑定 |

剩余验收是确认 staging 应用部署目标与 Vault worker URL 指向 staging，再在该托管站点重跑 API/UI 流程。测试账号不能从 Auth 删除，因为不可变交易账本外键；它已封禁、匿名化，故事正文和业务子记录已清除。旧样稿第五章仍有已记录的人工编辑修正；不能作为“全自动五章生成”成功的证据。模型提供方没有可读取的剩余额度接口，本轮不报告模型费用或 token 总量。
