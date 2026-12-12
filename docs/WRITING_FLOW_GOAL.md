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
