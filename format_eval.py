import json

with open("eval_report.json", "r", encoding="utf-8") as f:
    data = json.load(f)

text = data[-1]["generatedText"]
score = data[-1]["scores"]["total"]
feedback = data[-1]["scores"]["feedback"]

markdown = f"""# 最新 Evals 生成文章原文

**总分**: {score}/100
**裁判评价**: {feedback}

---

{text}
"""

with open("eval_latest_output.md", "w", encoding="utf-8") as f:
    f.write(markdown)

print("eval_latest_output.md generated.")
