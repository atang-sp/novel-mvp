# 连载小说质量闭环：部署前实现与验证记录

本文记录 2026-09-25 的试跑与部署前验证。2026-09-26，七项后续数据库迁移已应用到目标 Supabase；实际发布与托管环境验收状态以对应 GitHub Release 为准。

## 当前状态

代码已实现全书状态、逐章计划、记忆增量合并、定稿评审、局部修改复查、五章全书复核和私有导入入口。没有部署数据库迁移，也没有公开或导入旧五章样稿。五章新稿已完成共享校验与全书复核，私有导入 dry run 通过；第五章模型事实抽取多次失败后使用了有原文证据的编辑修正增量。人工复核另发现第二章“明天审计”与第三章同日下午审计冲突，已局部改成“今天下午”，同步更新各章记忆快照、重新评审，并对改动片段重新抽取事实，全部再次通过。两项人工介入均记录在 manifest 中。相关迁移现已在临时 PGlite PostgreSQL 中执行，并以真实五章新稿验证了私有导入、作者开启分享与局部修改后的记忆重建排队；远端 Supabase 端到端流程仍未验证，因此整体目标尚未验收完成。

## 生成流程前后

| 环节 | 原流程 | 当前流程 |
| --- | --- | --- |
| 章节计划 | 每章复用同一三阶段情节 | 新故事持久保存五个不同目标；试跑仅首章分阶段，后续章节按独有计划生成 |
| 全书记忆 | 试跑覆盖旧记忆；中文记忆提示忽略旧大纲与旧卡 | 提取本章事实增量，按稳定键合并；旧事实保留；新增事实、身份、日期和承诺须附正文证据 |
| 评审 | 单章自评分数可直接通过；失败时返回可保存 | 分列文笔、连续性、剧情推进；证据不足、解析失败或超时显示“未完成评审”；确定性冲突阻断保存；阅读页一键质检并保存，评审结果绑定当前正文 |
| 修改 | 整章重写 | 试跑只替换唯一定位的问题片段，随后重新评审与抽取；已保存章节局部改写先评审，再重建后续记忆 |
| 交付 | 试跑 Markdown 与阅读页脱节 | 仅五章全书审查通过后可由管理员导入为私有故事；作者仍须通过现有 18+ 与同意确认自行公开 |

已公开故事若被局部改写，数据库事务先关闭公开状态、重置受影响章节及后续记忆任务。新增章节也会在插入事务中关闭公开状态；分享页先读章节再核对公开状态，并对有全书状态的故事复查记忆进度。复核完成后作者才可重新开启分享。局部改写在数据库中存储已评审的去首尾空白正文，使内容与评审凭据使用相同字节；修改第二章及以后时保留此前章节的大纲摘要，丢弃从修改章开始的旧摘要。阅读页已移除“跳过记忆提取”的无效保存入口；未完成评审不会保存，正文改变或评审凭据过期时会重新质检。数据库迁移还约束直接 Data API 写入：作者不能直接改全书状态、最后记忆章节或受保护设定卡，章节插入须有匹配正文的评审凭据。设定集界面不把 worker 管理的连续性档案呈现为可编辑卡片。

## 改动文件

- 共享状态与质量判断：`src/lib/serial-continuity.ts`、`src/lib/eval-judge.ts`、`src/lib/prompts/zh.ts`。
- 试跑、局部复评和私有导入：`scripts/generate_serial.ts`、`scripts/revise_serial_trial.ts`、`scripts/import_serial_trial.ts`、`.gitignore`。
- 临时数据库运行验证：`scripts/verify_serial_db_local.cjs`、`package.json`、`package-lock.json`。
- 正式生成、评审和记忆：`src/app/api/generate/route.ts`、`src/app/api/generate/stage/route.ts`、`src/app/api/evaluate/route.ts`、`src/app/api/refine/route.ts`、`src/app/api/memory/route.ts`、`src/app/api/internal/memory-jobs/route.ts`。
- 故事与分享界面：`src/app/[locale]/stories/new/actions.ts`、`src/app/[locale]/stories/[id]/actions.ts`、`src/app/[locale]/stories/[id]/ReaderClient.tsx`、`src/app/[locale]/stories/[id]/CriticPanel.tsx`、`src/app/[locale]/stories/[id]/LorebookPanel.tsx`、`src/app/[locale]/share/[id]/page.tsx`。
- 数据库：`supabase/migrations/20260925094500_serial_state_memory_commit.sql`、`20260925094600_review_receipts.sql`、`20260925094800_serial_state_rebuild.sql`、`20260925094900_queue_legacy_serial_rebuild.sql`、`20260925095000_import_private_serial_trial.sql`、`20260925095100_hide_share_on_segment_write.sql`、`20260925095200_guard_serial_writes.sql`。
- 回归：`tests/serial-continuity.test.cjs`、`tests/serial-share.test.cjs`、`tests/stage-generation.test.cjs`、`tests/lore-selection.test.cjs`、`tests/story-settings.test.cjs`、`tests/reader-browser.cjs`、`tests/memory-worker.test.cjs`、`supabase/tests/serial-quality.test.sql`。

## 样稿回归与演练

- `serial_output_trial_5ch.md` 按章节标题解析为 5 章。全书审查发现第 3–5 章人称切换、第 4 章“周六/明天周一”矛盾，以及第 5 章未有可验证的局部目标兑现证据。
- 测试还覆盖旧事实不因新提取遗漏而消失、角色身份冲突、逾期承诺、评审服务失败不能通过，以及有正文证据的合法五章局部弧可以通过。新故事从引言正文推断叙述人称，忽略人物对白中的“我”，并识别“我抬头”一类先前漏掉的第一人称开篇。同一角色 ID 改写规范姓名会阻断，有正文依据的新别名可通过；已兑现承诺的原有兑现证据不可被后续章节覆盖，重复提及同一兑现证据则保持原样。对相邻章节明确写出“今天是周六”及“第二天……周一”的矛盾也会阻断，次日周日则通过。长引言之后的“今天是周六/明天周一”仍会阻断；若章节已推进到周日，“明天周一”可通过。证据必须匹配正文的唯一连续字串；仅标点差异会映射回正文原句，改写或多处匹配仍被拒绝。
- 受控真实生成：先运行 `npx tsx scripts/generate_serial.ts --chapters 1`，随后以 `--resume` 续跑至第五章；累计 48 次模型调用。前四章通过自动抽取。第五章正文评审通过，但自动抽取两次超时、后续三次返回了错误引文、非法到期章或改写旧身份。保留最后一次模型原始增量，编辑只删改无法证实的条目，保留可核对的事实、三十一台设备处理兑现、下周交人事部的新承诺与第六章计划。修正文件以正文和前情状态 SHA-256 绑定，`--editor-delta serial_quality_editor_delta.json` 仍经过共享合并器和全书复核；manifest 的 `editorialCorrections` 明确记录人工介入。当前 manifest 为 `complete`，并不代表第五章自动抽取成功。
- 随后的人工复核发现第二章将同日下午审计写成“明天”。`npx tsx scripts/revise_serial_trial.ts --patch-file serial_quality_patch.json` 只替换该句，并校正后续快照中的对应时间线证据。写回前检查全部快照和五章正文，修改章重新交给模型评审；得分 100 且到期承诺证据齐全。后续增加改动片段的事实重抽取与持久快照对照，模型再次提取到 `tomorrow_audit_huawei` 的新时间及原句，合并器验证无冲突。首次核验把先前已兑现的承诺误算为逾期；现在将现有快照中有正文证据的兑现项带入核验后重新通过。评审与抽取记录均绑定正文及前情 SHA-256；累计模型调用 50 次。分数不是唯一通过依据。
- 对获批章节再查明模型漏掉了一项“明天早上七点交表”的明确约定。共享状态合并现会从正文引号内的明确约定补全此项，定为下章到期；本地试跑状态已经按该确定性规则补齐。后续章节必须验证两项约定均兑现。
- 试跑脚本调用模型提供方，不调用应用的 `reserve_generation`，因此应用故事额度没有被扣减。模型提供方的剩余调用额度无法从当前接口读取，未作数值推断。
- 当前受控演练的 manifest 记录 50 次请求、264657 输入 token、283632 输出 token；这些是提供方返回的累计用量，包含失败前已完成的请求，不代表剩余额度。

## 验证命令

- `npm test`：发版时 103 项通过，0 失败；连续性回归使用仓库内固定五章样本，不依赖被忽略的个人试写文件。新增回归覆盖引言正文叙述人称、较晚出现的“今天/明天”日期矛盾、跨章次日日期、约定漏提取、角色规范姓名及承诺兑现证据不可被改写、评审失败、缺计划时不扣额度、分享边界、错误评审引文、多条线索同时解决，以及正式记忆 worker 读取旧大纲与设定卡、保留旧事实并在冲突时拒绝提交。
- `npm run test:ui`：浏览器夹具验证逐段生成、局部正文保存、幂等重试、未完成评审阻断保存、评审凭据失效后重新质检，以及移动端布局；夹具模型与持久化不是远端服务。
- `npm run lint`：通过，0 警告。
- `npx tsc --noEmit --pretty false`：通过。
- `npm run build`：通过。
- `git diff --check`：通过。
- `pglast.parse_sql`：`20260925*.sql` 全部 8 个迁移文件及新 pgTAP 文件通过 PostgreSQL 外层语法解析；此项只验证语法，函数和触发器运行另由下述临时数据库测试覆盖。
- `npm run test:db:local`：12 个适用迁移在 PGlite PostgreSQL 18 中执行，pgTAP 12/12 通过。运行路径验证未评审正文插入拒绝、凭据匹配后插入成功、作者公开、追加章节自动隐藏分享、直接写全书状态与连续性卡被拒绝、记忆原子提交与快照同步、私有五章导入、作者开启分享、局部修改后的精确正文存储和五章记忆任务重排，以及旧故事一次性重建。新增带真实 worker 连续性卡的第二章改写案例：直接删卡仍被拒绝，受授权的改写事务可清理旧卡、保留第一章大纲并清除第二章旧摘要。此本地测试用轻量 `auth` 与 `cron` 桩，不覆盖托管 Supabase 调度。
- `node scripts/verify_serial_db_local.cjs --trial-artifact`：使用已完成的真实五章新稿和六份记忆快照在临时数据库执行私有导入，检查五章、六快照、无重复记忆任务、不扣额度、作者可开启分享；随后在临时副本执行已评审局部修改，验证自动关闭分享与重建排队。运行时发现并修复了 `replace_story_segment` 中两处 `segment_id` 的 PL/pgSQL 歧义，以及受保护连续性卡令章节改写事务失败的问题；修复后复跑通过。真实远端没有导入。
- `npx tsx scripts/revise_serial_trial.ts --patch-file serial_quality_patch.json --reextract-existing --use-recorded-extraction`：复用已绑定 SHA-256 的第 2 章原评审与新模型事实抽取，验证改动时间线、全部快照和五章全书复核，返回 `bookAudit: passed`、`modelCalls: 50`。新修改默认重新调用评审和事实抽取；失败状态可按同一补丁重试。
- `npx tsx scripts/import_serial_trial.ts --owner-id 00000000-0000-4000-8000-000000000001 --dry-run`：在未完成时正确拒绝；局部复评与五章复核后返回 `{"valid":true,"chapters":5,"title":"迟到的反省","visibility":"private","editorialCorrections":2}`。该检查不连接数据库。此前入口的顶层 `await` 与项目 CommonJS `tsx` 不兼容，已修复。
- `supabase test db`：未运行；环境没有 Supabase CLI、Docker 或 PostgreSQL 命令。PGlite 临时数据库测试补充了 PL/pgSQL 的实际执行，但仍不等同于 Supabase 托管环境。最新只读探测中，目标 PostgREST 对 `serial_state_snapshots` 和 `story_review_receipts` 均返回 `404/PGRST205`，service role 的 OpenAPI 路径中也没有私有导入与旧故事重建 RPC；当前远端尚不具备完整迁移，不能完成私有导入或旧故事重建。没有部署迁移。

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
| 1. 持久全书状态与逐章计划 | `serialState`、初始快照和五个不同计划写入故事；生成 API 和试跑按当前章读取计划；样稿人称回归通过 | 离线通过；目标数据库迁移未部署 |
| 2. 旧大纲与记忆增量合并 | 正式 worker 运行测试证明读取旧大纲和设定卡、保留旧事实、阻断冲突；PGlite 验证原子提交和快照 | 离线通过；托管 worker 尚未串联验证 |
| 3. 定稿门禁与三项文学评分 | 旧样稿的跨章人称、日期和第五章未收束被阻断；失败评审返回未完成；浏览器夹具验证保存须复评 | 离线通过；托管评审与 Data API 尚未串联验证 |
| 4. 局部修改与五章复核 | 新稿五章全书审查通过；第二章局部修正后重评并重抽事实；PGlite 验证已保存章节改写后的记忆重排 | 有两项人工修正；第五章自动抽取和托管重建尚未完整通过 |
| 5. 私有导入、权限和分享边界 | 导入 dry run 通过；真实五章产物在临时数据库私有导入，余额不变，作者可自行开启分享，修改后自动隐藏 | 临时数据库通过；目标 Supabase 缺表和 RPC，真实导入与公开链接未验收 |

继续托管验收需要由获授权的环境维护者先应用本次数据库迁移，再提供目标账号 UUID（账号须已完成成人条款与余额初始化），在目标环境运行私有导入、记忆 worker、作者开启分享与局部修改回归。原任务明确要求不要部署或直接公开，当前未执行这两项操作。模型提供方没有可读取的剩余额度接口；只能报告 manifest 中的调用和 token 用量，剩余额度需要提供方后台或额度接口确认。

1. 当前远端缺少连载状态快照与评审凭据表，也缺少私有导入与旧故事重建 RPC；数据库迁移未部署。临时 PGlite 数据库已执行相关函数和触发器，并验证了私有导入事务与记忆原子提交，但实际 Supabase Auth、PostgREST、定时调度、模型 worker 串联及部署后的权限行为仍需在目标环境端到端验证；不能声称托管数据库流程已通过。
2. 新试跑的第五章事实增量需要编辑修正，自动抽取尚未在第五章连续成功。未来仍需复测无人工介入的五章流程。旧样稿不合格，不可作为导入对象。
3. 旧故事在创建时没有 `serialState` 或初始快照；作者可从故事页启动一次性逐章记忆重建，期间分享会关闭。临时数据库已验证一次性排队与重复请求拒绝，逐章模型 worker 及重建失败后的修改仍未做端到端实测。私有试跑导入现在同时写入每章记忆快照，允许之后安全重建受修改章节。
4. 模型评分只是文学参考；通过依据还包括独立规则、原文证据、承诺兑现和全书复核。剧情推进与同一事件的语义重复仍依赖模型判断，未做人工盲审。
