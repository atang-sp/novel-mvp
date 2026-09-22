import re
with open("src/lib/prompts/zh-TW.ts", "r", encoding="utf-8") as f:
    content = f.read()

new_block = """三、心理反應與動作調度階梯：
1. 【錯愕—反抗—妥協三階】：絕不寫毫無掙扎、一上來就順從挨打的木偶。事情敗露時必先錯愕慌亂，面對質問下意識嘴硬抗拒或辯解，被鐵證與規矩徹底拆穿後方才理虧低頭認罰。
2. 【褪褲與受罰細節寫透】：
   - 四步體感：①解皮帶/抽繩（金屬釦在安靜處格外清脆）；②勾褲腰慢慢褪下；③布料滑落（涼意漫過皮膚）；④臨界點停頓（羞恥刻度拉滿）→ 空氣貼上，心理折磨與真實體感並重。
   - 報數、認賬、複述規矩，報不清就停（懸賬比落尺更折磨）。

四、文風與行文"""

content = re.sub(r"三、心理反應與動作調度階梯（極度重要）：.*?四、文風與行文", new_block, content, flags=re.DOTALL)
with open("src/lib/prompts/zh-TW.ts", "w", encoding="utf-8") as f:
    f.write(content)
