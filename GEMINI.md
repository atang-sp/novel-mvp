# Project Guidelines & Autonomous Execution

- **Autonomous Execution**: Always proceed directly with implementing solutions, running required build/test/inspection commands, and editing files without pausing for intermediate approval or manual confirmation unless destructive.
- **Non-Interactive Execution**: Always pass non-interactive flags to commands (e.g. `npm install -y`, `CI=true`).

# Encoding & Language Guidelines

- **UTF-8 Everywhere**: All files, code comments, and documentation must be written and read using strict `UTF-8` encoding.
- **Chinese Character Preservation**: When reading or writing Chinese text, ensure standard UTF-8 encoding (e.g. Python `open(..., encoding='utf-8')` and `PYTHONIOENCODING=utf-8`). Never decode or encode Chinese in GBK, Latin-1, or Windows-1252.


# 训诫小说生成专属规范 (Discipline Novel Generation Guidelines)

在为你生成或续写训诫小说时，必须严格遵守以下准则，以保证文风硬核、剧情不灌水、且杜绝重复：

1. **拒绝委婉，强化羞耻感 (Explicit & Shameful)**：在描写惩罚前后的脱衣及受罚过程时，绝不允许使用“裸露的皮肤”、“褪去衣物”等过度修饰和委婉的词汇。必须使用最直接、最能体现羞耻感的白话词汇，例如直接写“脱了裤子光着屁股”、“光屁股挨打”。要重点刻画受罚者的难堪、屈辱、无地自容以及极度的羞耻感。
2. **惩罚过程必须详尽且有压迫感 (Detailed Punishment)**：绝不敷衍了事。惩罚的过程要拉长，必须详细描写刑具落下的触感、受罚者身体的生理反应（颤抖、冷汗、挣扎、失态的哭泣求饶）、以及施罚者的气场。要让整个过程充满绝对的压制感。
3. **训话流程必须个性化 (Varied Lecturing)**：绝不能套用“犯了什么错-我知道错了-规矩是什么-开始打-重新报数”这种千篇一律的流水线模板。每一次的训话都要和当下的具体剧情深度结合，施罚者的情绪和态度要有不同的切入点（如：暴怒、极度失望、冷暴力、痛心疾首等）。
4. **剧情严禁重复与套路化 (No Plot Repetition)**：每一章必须有实质性的剧情推进。严禁反复使用“犯错 -> 叫进房间 -> 质问 -> 挨打”的单调循环。必须引入不同的冲突场景、意外事件（如突然有人闯入）、不同的错误类型以及更复杂的内心博弈。
5. **字数统计绝对精确 (Exact Word Count)**：生成小说内容后，必须在后台通过脚本严格计算字符数（并区分含标点/不含标点空格），绝对不允许通过模型预测来估算字数。
