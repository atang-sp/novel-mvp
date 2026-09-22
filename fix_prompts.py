import re

def update_prompt(filepath):
    with open(filepath, "r", encoding="utf-8") as f:
        content = f.read()
    
    # We want to replace the "三、心理反应与动作调度阶梯：" block
    old_block_regex = r"三、心理反应与动作调度阶梯：.*?四、文风与行文"
    
    new_block = """三、心理反应与动作调度阶梯（极度重要）：
1. 【错愕—反抗—妥协三阶】：绝不写毫无挣扎、一上来就顺从挨打的木偶。事情败露时必先错愕慌乱，面对质问下意识嘴硬抗拒或辩解，被铁证与规矩彻底拆穿后方才理亏低头。
2. 【极度羞耻的“请罚”与“全裸剥底线”】：
   - 必须写透“脱裤子/被扒裤子”的艰难心理挣扎与动作细节。严禁隔着衣服或内裤打！所有的惩罚必须且只能打在完全光着的屁股上（肌肤完全暴露在空气中）。
   - 必须包含“褪去最后一层底裤/内裤”的描写，明确写出凉意贴上光裸皮肤的极度羞耻感。
   - 必须有规范的“请罚”环节（如被迫自己动手褪下裤子、摆好难堪的挨打姿势、甚至主动开口请罚），细致刻画主角在暴露光裸身体时的屈辱、难堪、战栗与防线崩塌。
   - 报数、认账、复述规矩，报不清就停。

四、文风与行文"""
    
    content = re.sub(old_block_regex, new_block, content, flags=re.DOTALL)
    
    with open(filepath, "w", encoding="utf-8") as f:
        f.write(content)

update_prompt("src/lib/prompts/zh.ts")
update_prompt("src/lib/prompts/zh-TW.ts")
