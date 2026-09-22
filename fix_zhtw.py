import re

with open("src/lib/prompts/zh-TW.ts", "r", encoding="utf-8") as f:
    content = f.read()

old_block_regex = r"三、心理反应与动作调度阶梯（极度重要）：.*?四、文风与行文"

new_block = """三、心理反應與動作調度階梯（極度重要）：
1. 【錯愕—反抗—妥協三階】：絕不寫毫無掙扎、一上來就順從挨打的木偶。事情敗露時必先錯愕慌亂，面對質問下意識嘴硬抗拒或辯解，被鐵證與規矩徹底拆穿後方才理虧低頭。
2. 【極度羞恥的“請罰”與“全裸剝底線”】：
   - 必須寫透“脫褲子/被扒褲子”的艱難心理掙扎與動作細節。嚴禁隔著衣服或內褲打！所有的懲罰必須且只能打在完全光著的屁股上（肌膚完全暴露在空氣中）。
   - 必須包含“褪去最後一層底褲/內褲”的描寫，明確寫出涼意貼上光裸皮膚的極度羞恥感。
   - 必須有規範的“請罰”環節（如被迫自己動手褪下褲子、擺好難堪的挨打姿勢、甚至主動開口請罰），細緻刻畫主角在暴露光裸身體時的屈辱、難堪、戰慄與防線崩塌。
   - 報數、認賬、複述規矩，報不清就停。

四、文風與行文"""

content = re.sub(old_block_regex, new_block, content, flags=re.DOTALL)

with open("src/lib/prompts/zh-TW.ts", "w", encoding="utf-8") as f:
    f.write(content)
