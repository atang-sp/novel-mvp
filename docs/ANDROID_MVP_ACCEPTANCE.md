# Android MVP 验收记录（2026-10-07）

本轮从 `main` 的 `1e5dca5` 开始。fetch 与 ff-only pull 后仍与 origin/main 一致。远端默认分支为 main，同时存在较旧的 master（023ac4e，属于 main 的祖先）。没有改默认分支、推送 tag、部署生产或修改生产数据库。

移动端原有改动保留后接入现有业务：邀请码 Auth metadata、标签/快速/进阶故事创建、库列表、AI SDK v6 UIMessage 流、共享评审凭据及 saveSegment 门禁、草稿 CAS 和记忆 worker 唤醒。原有 eval_report.json、eval_strict_report.json、fix_eval_judge.py 和 mobile/setup_android.sh 保留在工作区，不将历史报告改成新的通过结论。

## 运行与安装

mobile 是独立 npm/Expo SDK 57 工作区，React 19.2.3 / RN 0.86.3。Node 至少 22.13；使用 `npm ci` 安装。Web 根继续使用独立锁，tsconfig 不再跨工作区混用 React 类型。SDK 依据：

- https://docs.expo.dev/versions/v57.0.0/
- https://docs.expo.dev/versions/v57.0.0/sdk/expo/ （expo/fetch 流式读）
- https://docs.expo.dev/versions/v57.0.0/sdk/securestore/
- https://docs.expo.dev/versions/v57.0.0/sdk/crypto/
- https://docs.expo.dev/router/introduction/

APK 路径：`/home/atang/code/novel-mvp/.test-artifacts/apk/yaoge-novel-4151640-arm64.apk`，41,337,364 bytes（约 39.4 MiB），仅 ARM64。SHA-256：`10437fe73300423cd8af3d57b6fca11549033911fdd5251c074846f26d03d1cb`。源码 4151640d3090cb685e17f4b45868d7ac0318fd07；配套后端至少应用 404f068（新增稳定 UUID 权限迁移与记忆提取约束）。minSdk 24 / targetSdk 36。证书指纹 SHA-256：`fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`（Android Debug）。构建清单见 `.test-artifacts/apk/manifest.json`，内部包未公开发布。

安装：

```bash
rtk proxy adb install -r /home/atang/code/novel-mvp/.test-artifacts/apk/yaoge-novel-4151640-arm64.apk
```

宿主机未安装 adb，本轮通过已验证 Docker Android 工具链检查 USB/ADB，未连接设备。也可将 APK 传到手机，由文件管理器打开并允许安装。安装和实际启动均待真机验证。

应用 ID 为 com.atang.yaoge.novel。安装后首次连接可信的 HTTPS 测试服务；该服务必须部署本提交的 `/api/client-config` 与私有业务 API。服务配置只包含 public anon/publishable key；拒绝 service_role/secret key。也可通过 mobile/.env.example 所列三个 EXPO_PUBLIC_* 编译时绑定环境。凭据和私有环境文件不进入仓库。

本地测试 APK 使用 expo-android-build helper，以明确源码提交构建，属于内部验收包。正式发版必须先完成 master 分支决策并合入 master，不能直接从当前 main 衍生分支发版。安装方式为 `adb install -r <apk>`，或在 Android 手机上下载 APK 后允许浏览器/文件管理器安装。设备至少 Android 7，ARM64 包适用于 arm64-v8a 设备。

## 故障恢复约束

- 创建前保存精确命令及 UUID；响应丢失后重试同一作品 ID，不创建第二本书。
- 生成不会因进入页面或返回前台而自动启动。发送前保存 requestId、正文基线和指令；同一请求重试不分配新 ID。新生成/续写明确提示预留 1 点，退款以服务端结算为准。
- 字节解码和 SSE 帧解析遵循 text-delta.delta；只有非空正文、正常 stop、[DONE] 均出现才算完成。错误/截断保留已收到正文。离开页面或进入后台停止流，不自动重试。
- 本机写入串行化，避免早期写覆盖新正文；生成前/保存前写入失败即停止后续动作。更改正文或指令会失效当前评审和旧尝试的重放按钮。
- 云草稿继续使用现有 revision CAS 与显式版本选择，两份正文先归档再替换。正式章节只有共享评审凭据有效才可保存；保存响应丢失后按同一 segmentId 和正文确认。
- 章节提交后可读，记忆未完成时阻止下一章；失败任务通过现有 retryMemoryUpdate 重新排队。草稿以服务与用户隔离，退出账号不会删除。

## 当前证据边界

- 自动数据库：26 个业务迁移在临时 PGlite PostgreSQL 应用（不含 2 个依赖 pg_net/Vault 的 worker 调度迁移）；pgTAP 基线 12/12、AI 控制 12/12，以及评审凭据、额度、记忆事务、草稿冲突和重试运行检查通过。这不是托管 PostgreSQL/Cron 验收。
- 类型与 lint：Web、mobile 已通过；Expo doctor 21/21。
- Web production build 初次占位配置构建通过；后续从 404f068 独立 Git 快照、使用隔离本地服务配置构建亦通过，不证明托管环境配置正确。
- 自动回归：163 个测试通过；Web reader/长章节、创建/阶段生成/设定卡/额度浏览器回归通过。移动端导出的真实 Expo Web 组件通过全链路、断流/重复请求/草稿 CAS/保存丢响应/记忆等待回归；其中 Auth、API、模型使用 fixture，不等于真机证据。
- 真实隔离本地服务：Supabase PostgreSQL 17.11 + Auth + PostgREST + Kong 应用全部 28 个迁移。实际邀请码注册、密码登录、两账号隔离、重复创建、草稿 CAS、未评审保存拒绝、生成流、重复 requestId、评审、正式保存、重开、返回书库、记忆后下一章及云草稿重开均执行。
- 第一份模型稿真实评审为 83；经一次模型局部修订和人工修订后依次为 81、79、73，仍不能保存。完整人工修订稿真实评审为 88，才获得正常评审凭据并保存。所有早期正文保留在私有本地验收状态中；不将它称为模型一轮自动通过。
- 本地 worker：为隔离容器配置本地受信任 HTTPS 及 Vault URL/secret，没有关闭 TLS 校验。Cron 有 succeeded 运行记录，pg_net HTTP 响应有实际 200/500。任务第 1 次因 dueChapter=null、第 2 次因擅造已解决线索 key 被拒绝；补充提取提示的类型与旧 key 约束后，第 3 次 succeeded。last_memory_sequence 与 serialState.lastReviewedChapter 均为 1，再执行第二章生成。原类型、证据及连续性门禁保留。
- 真实扣费：邀请码 8 点，两次显式生成后为 6 点；相同请求重试及记忆处理中被拦截的生成均无额外扣费。第二章为未评审云草稿，没有标成正式保存章节。
- 用户确认尚无 staging；托管 worker/Cron、Android 可达的可信 HTTPS 服务及 Android 真机均待验收。USB 和 ADB 检查没有连接设备。
- Web 生产依赖审计已由 11 high / 4 moderate 修复为 0：sharp 0.35.4→0.35.5、source-map-js 1.2.1→1.2.2；shadcn CLI 和 Tailwind 构建插件归入 devDependencies。仅进行兼容补丁更新，没有 force/大版本降级。开发工具与移动端完整依赖树仍有审计告警，不能把生产依赖审计结论扩展到全部工具链。
- APK 构建成功、ZIP/ABI 与 apksigner 验证通过，签名证书为 Android Debug，非正式发布证书；完整来源为 4151640d3090cb685e17f4b45868d7ac0318fd07。后续后端迁移、记忆提示和验证改动另提交；mobile/src、mobile 的锁及共享移动端消息/草稿代码未改变。测试服务必须同时应用后续后端提交。

## 质量核验

历史普通报告 30 篇，两个题材各 15 篇：28 篇 100 分、另两篇 60/75 分。历史严格报告 30 篇，0 篇达到 85，范围 -10 至 45，平均 21.93。历史严格报告缺少正文 hash 和来源提交，不能作为当前模型质量通过证明。

本轮用本机安全配置中的 OpenCode Go 凭据，对原报告第 0/1 个样本进行真实严格复评，保留原标准及失败样本；得分 5、-10，0/2 达标。实际 2 次模型调用，提供方返回 inputTokens 13945 / outputTokens 1219；不推算费用或剩余额度。失败覆盖逻辑硬伤、回避光裸、脱衣抗拒不足、心理套路、文风注水。没有把失败样本删去、放宽红线或将负分强行改成通过。


随后对两个不同题材执行当前普通生成评测：3 阶段生成、评审和必要修订，初始分 80/100，经 1/0 次修订最终均为 100；10 次调用，inputTokens 54901 / outputTokens 24355。对这两份新生成正文再执行原严格标准，分数为 30、25，0/2 达标；2 次调用，inputTokens 15733 / outputTokens 963。普通评测通过不代表严格质量通过。

本轮评测脚本共 14 次完成调用；真实本地 API 共 11 次完成调用（生成 2、评审 5、局部修订 1、记忆提取 3）。合计 25 次，提供方返回 inputTokens 114471 / outputTokens 44731。逐次明细在 `.test-artifacts/real-provider-usage-total-20261007.json`；不推算现金费用或提供方剩余额度。没有扩大到 30 个样本。

新增的评分校验按原 rubric 扣分求和，拒绝缺项、重复项、未知规则及无效扣分，不信任模型的算术结果；严格负分继续保留。生成或评审失败的选中样本及部分正文继续写入新报告。新运行清单记录来源提交及模型标识，历史报告保持原样。

新评测默认只选 2 个样本；扩大需显式 --samples / --indices。输出采用新文件并拒绝覆盖旧报告；每次调用记录输入/输出 SHA-256、finishReason 与提供方用量。普通评测的缺失/解析失败不再被当成无需修订，修订评审解析失败不再沿用旧分数。Google provider 从不兼容的 v4 切回 AI SDK 6 对应的 ai-v6/v3 系列，并在应用 provider 返回类型上显式检查兼容性。

复跑示例（shell 需以 rtk 前缀执行）：

```
rtk proxy npm test
rtk proxy npm run lint
rtk proxy npm run lint:mobile
rtk proxy npm run typecheck:mobile
rtk proxy npm run test:db:local
rtk proxy npm run test:ui
rtk proxy npm run test:p0-ui
rtk proxy npm run eval:strict -- --samples 2 --output .test-artifacts/new-strict.json
```

本轮私有输出位于 .test-artifacts/eval-strict-real-20261007.json 及 .usage.json。它们没有进入仓库，也没有公开用户作品。

## 已修复的实际兼容问题与剩余范围

真实 Auth/API 发现稳定作品 UUID 缺少列级 INSERT 权限。新增 `20261007152000_allow_client_story_ids.sql` 仅授予 authenticated 对 id 的插入权限，保留所有权 RLS、id 更新限制及其他敏感列限制；本地真实 API 和 PGlite 均重测。目标测试环境必须应用该迁移。

移动端 MVP 未实现 Web 的所有工具：完整 lorebook/故事设置管理、批量抽卡、逐段 AI 精修、分享和导出仍以 Web 为准；本轮核心路径可人工编辑正文并重新评审。服务首次连接当前要求手动输入可信 HTTPS 地址，尚无托管测试实例可预填。正式发版仍需 master 决策；没有合入 main 或 master、公开 APK 下载、打 tag 或修改生产。

私有本地账号、配置与验收 harness 保存在 `/home/atang/.cache/novel-mvp-acceptance/`（目录 700，凭据文件 600），未进入仓库。隔离服务采证后停止，数据库卷及私有验收状态留存以便复核，不包含生产用户作品。再次启动需恢复隔离容器的本地 TLS CA；本机 DNS search 曾令 Kong 上游解析到 fake-IP，去除该隔离容器的 search 并 reload 后实际 API 可用，没有修改主机/Docker 全局 DNS。可以复核 `.test-artifacts/local-api-acceptance-20261007.json`，它不包含账号口令或令牌。

## 交付与发布边界

已生成内部 APK、实现提交 4151640、真实联调修复提交 404f068、审查补丁 `.test-artifacts/novel-android-mvp-review.patch`。用户的 master-only 要求继续生效：远端现有 master 是 main 的较早祖先，将本轮历史合入 master 会同时承接 main 的既有历史，因此在作出分支策略决定前不更新远端 main/master、不发正式版本；本轮实现通过独立分支提交 MR 审查。没有修改默认分支。

剩余最少操作：确定 master 承接策略；准备 Android 可达且证书可信的 HTTPS 测试 API/Auth 地址（不能在手机填写 127.0.0.1），应用全部迁移、配置模型与 Vault worker/Cron；接入开启 USB 调试或已配对 ADB 的 Android 设备完成安装、流式生成、后台/断网恢复和持久化验收。安全配置留在本地文件，无需在聊天提供凭据。

## MR 检查补充（2026-10-08）

MR #18 的初次 GitHub CI：mobile 通过，Vercel preview Ready，verify 在 npm test 失败（162/163），后续类型、lint、构建和数据库步骤未执行。实际原因是 verify 使用 Node 20，而锁定的 Supabase SDK 2.116.0 要求 Node 22+；原生 Bearer 契约测试构造客户端时缺少原生 WebSocket。已在 Node 20.20.2 复现，同一组契约测试在 Node 22.14.0 为 9/9。

Web/mobile CI 现共用 .nvmrc 的 Node 22.14.0，根 package.json/锁文件声明最低运行版本，并同步本地及部署文档。没有跳过测试、模拟 WebSocket 或降低断言。Node 22.14.0 本地全量测试 163/163、Web 类型检查和 lint 通过；远端完整 CI 结果以 MR 最新提交状态为准。严格质量、托管 worker 与 Android 真机的未完成边界保持不变。
