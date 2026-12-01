# 创作引擎 P0 验收

基线为远端 `main` 上的 v1.7.46（`ebc8e8bb61d927d439a8f7ebaa1e4096263c0543`）。固定复现语料见 `tests/fixtures/creation-engine-p0.cjs`。

## 基线复现

在应用代码仍为基线时运行 `node --test tests/creation-engine-p0.test.cjs`。两项断言均按预期失败。用例经过实际生成和普通保存路由，在 OpenAI-compatible SDK 请求边界捕获消息，并使用隔离 PostgreSQL 执行保存。

| 样本 | 生成请求 | 普通保存质检请求 | 保存结果 |
| --- | --- | --- | --- |
| 东门改向 | 无规划调用，旧节拍“找出西门失火的原因”仍在 | 旧节拍仍是计划判据，东门新节拍缺失 | `REVIEW_REQUIRED` |
| 第 4 章辨认黄铜钥匙 | 包含第 1 章“三道斜纹”的确立事实 | 加入 40 条近期巡船记录后缺失该事实 | `REQUIREMENTS_UNVERIFIED`，无通过凭据且正文未写入 |
