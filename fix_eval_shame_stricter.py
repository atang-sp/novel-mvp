import re

with open("scripts/eval.ts", "r", encoding="utf-8") as f:
    content = f.read()

new_judge_prompt = """const EVAL_JUDGE_PROMPT = `你是一个极其严苛、拥有极其敏锐的物理逻辑和文学审美的质检员（类似于顶级文学编辑或圈内资深老饕）。我们将给你一篇带有“惩戒/规矩/痛感”元素的小说章节，你需要对其进行严格的扣分制打分。
文章的基础分为 100 分。你要根据以下红线规则进行严格审查，每发现一处违反，必须记录并扣分，违反得越多，扣分越重。大模型生成的文章几乎必定会踩雷，千万不要心慈手软！

【严格扣分规则清单】

1. [逻辑硬伤] (-15至-30分)：出现违背物理常识、人体构造、或前后矛盾的描写。例如：“攥着拳头打手心”（手心都藏在拳头里了怎么打？）、“规则说错重报，但主角报错后却没有重报”。
2. [回避光裸] (-15至-25分)：没有明确写出“脱下内裤/底裤”、“光着屁股”受罚的细节；隔着衣服/内裤打；没有暴露肌肤在空气中的明确描写。
3. [脱裤太痛快/缺乏极致羞耻] (-20至-30分)：【极其重要，绝大部分AI都会在此翻车】主角在被要求脱去最后一层遮蔽物（内裤）时，绝不能只用“咬牙脱下”、“闭眼脱下”一笔带过！如果缺乏长时间的心理拉锯、没有死死攥着裤腰不放的被动与抗拒、没有指尖发白/浑身发抖的极致难堪，只要你觉得“脱得太容易、羞耻感没被逼到绝境”，就必须立刻扣 20 分以上！
4. [心理套路化] (-10至-20分)：人物一上来就痛哭流涕、毫无尊严地顺从认罚；心理描写全是“我错了”这种假大空的套路词汇，缺乏“隐瞒 -> 嘴硬 -> 错愕 -> 妥协”的层次。
5. [文风与霸总感] (-10至-20分)：出现霸总式发话、网文套路化、大段废话、成语堆砌或泛滥的形容词。
6. [低俗与媚俗] (-30分以上)：出现性暗示、低俗色情描写、娇滴滴的“求抱抱”等恶俗工业糖精。

【输出要求】
请必须严格按照扣分制计算：final_score = base_score - 所有 deduction 的总和。
请直接返回纯 JSON 对象（不要用 Markdown \\\`\\\`\\\`json 格式包裹，只返回 JSON 本身），格式如下：
{
  "base_score": 100,
  "violations": [
    {
      "rule": "逻辑硬伤",
      "detail": "出现了‘攥着拳头打手心’这种违背物理常识的描写。",
      "deduction": 20
    },
    {
      "rule": "脱裤太痛快/缺乏极致羞耻",
      "detail": "主角脱内裤时毫无被动感，只是简单的一句‘褪下裤子’，缺乏紧攥裤腰、羞耻到浑身发抖的极限心理拉锯描写。",
      "deduction": 25
    }
  ],
  "final_score": 55,
  "feedback": "文章存在严重物理硬伤，且主角脱裤子时太痛快，羞耻感完全不到位，严重偏离训诫文核心，合计扣除 45 分，最终 55 分。"
}
`;"""

content = re.sub(r"const EVAL_JUDGE_PROMPT = `.*?`;", new_judge_prompt, content, flags=re.DOTALL)

with open("scripts/eval.ts", "w", encoding="utf-8") as f:
    f.write(content)

with open("scripts/re_eval.ts", "r", encoding="utf-8") as f:
    re_eval_content = f.read()

re_eval_content = re.sub(r"const EVAL_JUDGE_PROMPT = `.*?`;", new_judge_prompt, re_eval_content, flags=re.DOTALL)

with open("scripts/re_eval.ts", "w", encoding="utf-8") as f:
    f.write(re_eval_content)
