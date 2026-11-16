import { PROSE_RULES, ProseRuleCategory } from './prose-rules';

export interface ProseMatch {
  ruleId: string;
  category: ProseRuleCategory;
  severity: 'error' | 'warning';
  description: string;
  match: string;
  offset: number;
  replacement?: string;
}

export interface FilterResult {
  filtered: string;
  matches: ProseMatch[];
  stats: {
    errors: number;
    warnings: number;
    autoFixed: number;
  };
}

/**
 * 过滤散文文本，匹配规则并执行自动修复。
 * @param text 输入文本
 * @param locale 地区设置（默认：zh）
 * @returns 过滤结果及统计信息
 */
export function filterProse(text: string, locale: 'zh' | 'en' | 'zh-TW' = 'zh'): FilterResult {
  const activeRules = PROSE_RULES.filter(rule => rule.locales.includes(locale));
  const matches: ProseMatch[] = [];
  const stats = { errors: 0, warnings: 0, autoFixed: 0 };

  // 1. 查找所有匹配项
  for (const rule of activeRules) {
    // 重置正则表达式状态
    rule.pattern.lastIndex = 0;
    let matchArr;

    while ((matchArr = rule.pattern.exec(text)) !== null) {
      matches.push({
        ruleId: rule.id,
        category: rule.category,
        severity: rule.severity,
        description: rule.description,
        match: matchArr[0],
        offset: matchArr.index,
        replacement: rule.replacement !== null ? rule.replacement : undefined
      });

      if (rule.severity === 'error') {
        stats.errors++;
      } else if (rule.severity === 'warning') {
        stats.warnings++;
      }
    }
  }

  // 2. 检测重复的连续段落
  const paragraphs = text.split('\n');
  for (let i = 0; i < paragraphs.length - 1; i++) {
    const current = paragraphs[i].trim();
    const next = paragraphs[i + 1].trim();

    if (current && next && current === next) {
      // 计算偏移量
      const searchLines = paragraphs.slice(0, i + 1).join('\n');
      const offset = searchLines.length + 1; // +1 表示换行符

      matches.push({
        ruleId: 'duplicate-paragraph',
        category: 'format_violation',
        severity: 'error',
        description: '发现重复的连续段落',
        match: next,
        offset: offset,
        replacement: '' // 自动修复：删除重复的段落
      });
      stats.errors++;
    }
  }

  // 3. 根据偏移量降序排序（以便从后向前替换，避免偏移量错乱）
  matches.sort((a, b) => b.offset - a.offset);

  // 4. 执行自动修复
  let filtered = text;
  for (const match of matches) {
    if (match.replacement !== undefined) {
      const before = filtered.substring(0, match.offset);
      const after = filtered.substring(match.offset + match.match.length);
      
      let replacementStr = match.replacement;
      const rule = activeRules.find(r => r.id === match.ruleId);
      
      // 处理替换逻辑，尤其是含有捕获组的替换（如 Markdown 加粗 $1）
      if (rule && rule.pattern && match.replacement.includes('$1')) {
        rule.pattern.lastIndex = 0;
        replacementStr = match.match.replace(rule.pattern, match.replacement);
      }

      filtered = before + replacementStr + after;
      stats.autoFixed++;
    }
  }

  return { filtered, matches, stats };
}

/**
 * 快速检查文本中是否包含错误级别的违规内容。
 * @param text 输入文本
 * @param locale 地区设置（默认：zh）
 * @returns 是否存在错误
 */
export function hasProseErrors(text: string, locale: 'zh' | 'en' | 'zh-TW' = 'zh'): boolean {
  const activeRules = PROSE_RULES.filter(rule => rule.locales.includes(locale) && rule.severity === 'error');
  
  for (const rule of activeRules) {
    rule.pattern.lastIndex = 0;
    if (rule.pattern.test(text)) {
      return true;
    }
  }
  return false;
}

/**
 * 格式化输出过滤报告。
 * @param matches 匹配项列表
 * @returns 格式化后的中文报告
 */
export function formatFilterReport(matches: ProseMatch[]): string {
  if (matches.length === 0) {
    return '✅ 未发现任何行文问题。';
  }

  let report = '📄 行文过滤报告：\n\n';

  for (const match of matches) {
    const icon = match.severity === 'error' ? '❌' : '⚠️';
    const status = match.replacement !== undefined ? '🔧 [已自动修复]' : '👀 [需人工检查]';
    
    report += `${icon} ${match.description} (${match.category})\n`;
    report += `   发现内容: "${match.match}"\n`;
    report += `   状态: ${status}\n\n`;
  }

  return report.trim();
}

const DEDUP_PREFIX_MIN = 200;

/**
 * Strip echoed continuation from AI-generated text.
 *
 * When resuming a chapter the existing draft is sent as `continuation`.
 * Some models ignore the "don't repeat" instruction and echo the full
 * continuation before appending new content.  This function detects that
 * overlap and returns only the genuinely new portion.
 *
 * @param existing  The draft content that was already present before generation.
 * @param generated The raw text returned by the model (should be new content only).
 * @returns The deduplicated generated text (unchanged when no echo is detected).
 */
export function deduplicateContinuation(existing: string, generated: string): string {
  if (!existing || !generated) return generated;

  const trimmedExisting = existing.trimEnd();
  const trimmedGenerated = generated.trimStart();

  if (trimmedExisting.length < DEDUP_PREFIX_MIN) return generated;
  if (trimmedGenerated.length <= trimmedExisting.length) return generated;

  const prefix = trimmedExisting.slice(0, DEDUP_PREFIX_MIN);
  if (!trimmedGenerated.startsWith(prefix)) return generated;

  const idx = trimmedGenerated.indexOf(trimmedExisting);
  if (idx === -1) {
    if (trimmedGenerated.startsWith(trimmedExisting)) {
      return trimmedGenerated.slice(trimmedExisting.length);
    }
    return generated;
  }

  return trimmedGenerated.slice(idx + trimmedExisting.length);
}
