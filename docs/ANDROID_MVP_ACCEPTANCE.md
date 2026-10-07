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

- 自动数据库：全部 25 个迁移在临时 PGlite PostgreSQL 应用；pgTAP 基线 12/12、AI 控制 12/12，以及评审凭据、额度、记忆事务、草稿冲突和重试运行检查通过。这不是托管 PostgreSQL/Cron 验收。
- 类型与 lint：Web、mobile 已通过；Expo doctor 21/21。
- Web production build 通过（本地占位配置），不证明真实后端配置正确。
- 浏览器回归和 APK 构建仍在进行；以最终交付记录为准。
- 用户确认尚无 staging。隔离本地 Supabase 正在尝试启动；真实 Auth/API、托管 worker/Cron 和 Android 真机均不得据此标为通过。
- npm audit --omit=dev 未通过：现有 Web 依赖树 11 high / 4 moderate，多项来自构建/CLI 依赖，另有 sharp/source-map-js。没有使用 force 升级来掩盖。最终交付须保留此限制。

## 质量核验

历史普通报告 30 篇，两个题材各 15 篇：28 篇 100 分、另两篇 60/75 分。历史严格报告 30 篇，0 篇达到 85，范围 -10 至 45，平均 21.93。历史严格报告缺少正文 hash 和来源提交，不能作为当前模型质量通过证明。

本轮用本机安全配置中的 OpenCode Go 凭据，对原报告第 0/1 个样本进行真实严格复评，保留原标准及失败样本；得分 5、-10，0/2 达标。实际 2 次模型调用，提供方返回 inputTokens 13945 / outputTokens 1219；不推算费用或剩余额度。失败覆盖逻辑硬伤、回避光裸、脱衣抗拒不足、心理套路、文风注水。没有把失败样本删去、放宽红线或将负分强行改成通过。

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
