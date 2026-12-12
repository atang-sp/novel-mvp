# 窈歌 AI 2.0 创作流程

本地分支 feat/writing-flow-v2，独立目录 /home/atang/workspace/novel-mvp-writing-v2。2026-12-12 fetch 验证 origin/main 为 c57e8777ae6ea5ed44835d12468fd3640d66601e。只用合成正文、隔离库和本地提交，未授权推送、MR、生产写入、迁移或发布。变更依次为生成、质检、修复和界面，逆序 revert 回滚。证据目录 .test-artifacts。

## Phase 0 基线与诊断

- Node 26.13.1，HUSKY=0 npm ci。node --test tests/{reasoning-token-budget,prompt-continuation-improvements,stage-generation,chapter-instructions,critic-review,save-established-facts,refine,refine-review,refine-stability,manual-revision-stream}.test.cjs 通过 185/185（baseline.log）。旧测试会接受短档及多轮重写。
- 在 tests/reader-browser.cjs --immersive 的本地 HTTP 处理器按请求计数。原版第 3 章 standard，选择短档后续写和换一个均为 short，改 long 后第 4 次生成和完成章对同稿各发一次 save 质检（old-ui.log）。必须先 build 生成 CSS，否则弹窗遮罩拦截点击。
- 让 sendReview 返回 complete、needsRevision=false、REQUIREMENTS_UNVERIFIED 且无凭据。点击 AI 修复前后累计质检、整章修订、局部修订均为 [2,0,0]，同时出现修订通过和保存通过（old-false.log）。注入 REFINE_TIMEOUT 触发 3 次 revise，一次成功后复检连续失败 3 次，展示回调 0 次。
- 历史单作品 26 次中 21 次未核实、3 次需修订、2 次通过，中位约 35 秒。15 次保存中 14 次跳过。3 次修订中 2 次带指令整章在仍有进展时耗尽 155 秒，无法据此推断原因、输入长度或自动修复成功率。未读取线上正文。诊断约束和失败分类待验证。

## 进度及恢复入口

1. 长文生成处理中。核对普通、快速、同章、三阶段、换候选、改向和 50000 字上限。
2. 质检待做。完成章单次核心检查，有效凭据复用，硬伤与建议分离，缺证重核，独立跳过。
3. 修复待做。单轮局部补丁、批量冲突和部分重试、候选先持久化后复检、分段长章、撤销与取消。
4. 界面待做。主操作、问题证据、就近恢复、四语言、桌面及 390px。
5. 验收待做。五章、同章超过 15000、20000 至 30000 长稿、真实适配器及隔离数据库读回。模型冻结对照与夹具分报。检查同稿重复、假通过、越界、丢稿均为零，局部修复成功率至少 95%，修复及核心质检 P95 分别 30、45 秒。完整 CI、移动契约与回滚说明。

## 第一组 · 长文生成

- probe-old.log 中从沉浸切到专业后可见 4000–5000 字，HTTP 仍为 standard。快速开篇及其下一轮均 short。构建 CSS 后原流程通过（base-styled.log）。新增路由断言在旧版失败（red-length.log）。
- ReaderClient 不再选择或发送 continuationLength。/api/generate 仍解析三个旧值，但统一忽略，作者文字指令优先。chapter-lengths 计算本次新增目标、预算及剩余空间，默认 12288 tokens，low 加 4096。规划与四语言普通、进阶写作提示共用目标。仅临近 50000 时留收句空间并提示手动分章，保留流式硬上限。数字篇幅做保守识别，其他表达仍交给模型。首章按剩余阶段分配。
- 生成相关 46 项通过（gen.log），沉浸用例、lint、tsc 通过。冻结实验用 git archive c57e877 src tests messages 解到 .test-artifacts/baseline，前两臂设置 WRITING_APPLICATION_DIR 指向该目录，第三臂清空。依次 node scripts/writing/flow-length.cjs standard、length、progression，真实模型追加 --live。先验证出口只变篇幅及预算，再验证只变系统提示，夹具 6/6。进程凭据 401 api_key_expired，独立本机 CLI 探针 200，输入/输出 7/2 tokens，真实实验已启动。凭据均未落盘。

## 第二组 · 保存与诊断（进行中）

- 第一组提交 a6ee839。新增实验发现小样本仍常偏短，补充默认 4500 字的场景分配提示及四语言空白页、失败、篇幅文案。后续指令和慢节奏仍优先。
- 删除普通、回显消除、三阶段、抽卡采纳的自动评审。完成章共用 save 路径。相同请求合并，按请求、记忆、偏好、计划、上下文及有效时间复用成功结果，保存 RPC 再核验，报告完成本身不能解锁通过。分章及单独确认跳过保留独立流程。核心请求聚焦硬性核查，文学点评由作者选择。计划未达标单列建议，独立核对作者要求、事实、到期承诺，双侧依据缺失时收回通过资格。
- 新增 20261212200000_writing_diagnostics.sql。旧库实测 CHECK 拒绝 eval_review_quality（db-red2.log），旧 outcome 含逗号和斜杠且超长（diag-red.log）。新编码 j/e/r/s 表示 JSON、证据、评分不全、待评分，k/t/d/h 表示保留、总数、丢弃、未证高分，进度 q/f/l 表示排队、首末进展毫秒，缺值用减号。按请求 ID 关联类型、输入长度、超时与结果，无正文。保留权限、14 天清理和 64 字符限制。npm run test:db:local 57 迁移及诊断 28/28 通过（db-green2.log）。降级时先回滚应用，保留增量约束至新事件过期，无新事件后可恢复 20261206500000 最后一段约束。未在线执行。
- 质检 62/62（critic2.log），沉浸式无自动检查、完成单次、缺证无修复按钮无假通过、三阶段恢复通过（review-ui.log、stage2.log）。按新流程更新 scripts/writing/scenario.cjs 及 five-chapters.cjs，接通状态查询。SDK 路由、断流恢复、改向、故意错误拒绝、修订、保存及提示词回读通过（fixture3.log）。隔离 PostgreSQL 5/5 章 passed，含旧章改写、记忆重建、第五章 OVERDUE_PROMISE 和 409 拒绝、同章续写后保存及刷新回读（writing/five-chapters/evidence.json）。固定模型响应，不代表真实耗时。专业修复及全套 CI 待后续回归。

### 真实模型探索性篇幅对照

使用 deepseek-v4.1-flash、low、冻结的 advanced 第 1 章续写 recall-1 和 multi-1。按标准、预算、推进、场景分配顺序运行。每一步在适配器出口断言除指定变量外完整 JSON 一致。最后一组 paced 增加场景分配提示。复现前三组时第三组使用 a6ee839 源码，第四组用本组源码，旧版和第三组分别指定 WRITING_APPLICATION_DIR。原始输入输出见 .test-artifacts/writing/flow-length/。基准请求为 2560+4096 tokens，其余 12288+4096。下表依次为去首尾空白后的字符数、首个非空增量秒数（最后一次供方请求）、操作总秒数（含重试）、供方输入/输出 tokens。

|组别|磁卡归属|核对潮汐表|4000–5000 命中|
|---|---|---|---|
|原标准档|478 / 38.71 / 42.01 / 1004+3025|664 / 3.44 / 12.29 / 1014+614|0/2|
|仅篇幅预算|4514 / 11.16 / 72.71 / 1007+3714|2938 / 3.92 / 39.83 / 1017+2256|1/2|
|增加推进提示|3356 / 72.99 / 110.43 / 1072+6805|3359 / 5.23 / 46.31 / 1082+2566|0/2|
|再加场景分配|3698 / 7.78 / 50.98 / 1132+2907|5362 / 4.73 / 68.39 / 1142+3825|0/2|

八次操作均 stop，无截断、取消或未完成。9 次传输中仅预算组磁卡首次 ECONNRESET，自动重试一次。未返回失败调用用量和货币账单。探针之外已知共 8470 输入及 25712 输出 tokens。这个实验只度量模型，初版内存适配器缺少 checkpoint_generation_output 导致长输出中途检查点告警，后补夹具映射，持久化另看五章实库。每一臂两篇都提到磁卡和交接或翻阅核对。标准档偏短，预算组核对潮汐表开头回显上一段，推进组把查表发展到查货船吃水，场景分配组磁卡交还前多了编号核验。长于 12 字的完全相同段落在单次输出内均未重复，不能排除语义重复或注水。最后一组去所有空白 3536、5143，字数未稳定命中。样本不足，不能以这组推出全站成功率。
