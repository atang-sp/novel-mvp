import re

with open('src/app/[locale]/stories/[id]/ReaderClient.tsx', 'r', encoding='utf-8') as f:
    content = f.read()

print("evalResult" in content)
