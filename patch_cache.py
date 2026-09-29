import re

with open('src/app/[locale]/stories/[id]/ReaderClient.tsx', 'r', encoding='utf-8') as f:
    content = f.read()

# Add the two useEffects right after setRefineFailed state
target_str = "  const [refineFailed, setRefineFailed] = useState(false)"

use_effects = """  const [refineFailed, setRefineFailed] = useState(false)

  React.useEffect(() => {
    try {
      const cached = localStorage.getItem(`novel_eval_${storyId}`)
      if (cached) {
        const parsed = JSON.parse(cached)
        if (parsed.content && parsed.result) {
          setEvaluatedContent(parsed.content)
          setEvaluatedSourceId(parsed.sourceId || null)
          setEvalResult(parsed.result)
        }
      }
    } catch (e) {
      // ignore
    }
  }, [storyId])

  React.useEffect(() => {
    if (evaluatedContent && evalResult) {
      try {
        localStorage.setItem(`novel_eval_${storyId}`, JSON.stringify({
          content: evaluatedContent,
          sourceId: evaluatedSourceId,
          result: evalResult
        }))
      } catch (e) {}
    }
  }, [evaluatedContent, evaluatedSourceId, evalResult, storyId])"""

content = content.replace(target_str, use_effects)

with open('src/app/[locale]/stories/[id]/ReaderClient.tsx', 'w', encoding='utf-8') as f:
    f.write(content)
