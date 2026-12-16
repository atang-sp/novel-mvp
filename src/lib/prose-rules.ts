export type ProseRuleCategory = 
  | 'banned_cliche' 
  | 'content_violation' 
  | 'format_violation' 
  | 'overused_expression' 
  | 'physical_impossibility';

export interface ProseRule {
  id: string;
  category: ProseRuleCategory;
  pattern: RegExp;
  description: string;
  replacement?: string | null;
  severity: 'error' | 'warning';
  locales: ('zh' | 'en' | 'zh-TW' | 'ja')[];
}

export const PROSE_RULES: ProseRule[] = [
  // banned_formal_body_terms
  {
    id: 'formal-buttocks',
    category: 'banned_cliche',
    pattern: /臀(?:部|峰|肉|瓣|尖|沟|腿交界|儿)?/gu,
    description: '视作品风格考虑更口语的词汇。',
    replacement: '屁股',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'formal-undress',
    category: 'banned_cliche',
    pattern: /褪[去下](?:衣物|长裤|裤子|外裤|内裤)/gu,
    description: '视语境考虑更直白的动作描述。',
    replacement: null,
    severity: 'warning',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'euphemism-exposed-skin',
    category: 'banned_cliche',
    pattern: /(?:裸露的皮肤|裸露的肌肤|光洁的肌肤|粉嫩的肌肤)/gu,
    description: '涉及身体暴露时改用自然直白的白话描写。',
    replacement: null,
    severity: 'warning',
    locales: ['zh', 'zh-TW']
  },

  // banned_cliche
  {
    id: 'cedar-scent',
    category: 'banned_cliche',
    pattern: /(?:雪松的冷香|雪松味道|淡淡的雪松)/gu,
    description: '可斟酌的表达：雪松的冷香',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'ritual-simile',
    category: 'banned_cliche',
    pattern: /(?:像|如同|仿佛)某种仪式/gu,
    description: '可斟酌的表达：像某种仪式',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'verdict-simile',
    category: 'banned_cliche',
    pattern: /像[^，,。.]*判决书/gu,
    description: '可斟酌的表达：像...判决书',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'death-god',
    category: 'banned_cliche',
    pattern: /宛如死神降临/gu,
    description: '可斟酌的表达：宛如死神降临',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'air-frozen',
    category: 'banned_cliche',
    pattern: /空气(?:仿佛|似乎|好像)凝固/gu,
    description: '可斟酌的表达：空气仿佛凝固',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },

  // overused_expression
  {
    id: 'sandpaper',
    category: 'overused_expression',
    pattern: /(?:干涩|干|哑)得像砂纸/gu,
    description: '过度使用的表达：像砂纸',
    replacement: '干涩',
    severity: 'warning',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'rooted-feet',
    category: 'overused_expression',
    pattern: /脚底(?:像)?生了根/gu,
    description: '过度使用的表达：脚底生了根',
    replacement: '僵在原地',
    severity: 'warning',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'gasp',
    category: 'overused_expression',
    pattern: /倒吸一口凉气/gu,
    description: '过度使用的表达：倒吸一口凉气',
    replacement: '深吸了一口气',
    severity: 'warning',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'pupil-shrink',
    category: 'overused_expression',
    pattern: /瞳孔(?:微|骤)缩/gu,
    description: '过度使用的表达：瞳孔骤缩',
    replacement: '眼神一凛',
    severity: 'warning',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'throat-bob',
    category: 'overused_expression',
    pattern: /喉结(?:上下)?滚动/gu,
    description: '过度使用的表达：喉结滚动',
    replacement: '咽了下口水',
    severity: 'warning',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'invisible-hand',
    category: 'overused_expression',
    pattern: /仿佛被一只无形的手/gu,
    description: '过度使用的表达：无形的手',
    replacement: '似乎被什么',
    severity: 'warning',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'electric-shock',
    category: 'overused_expression',
    pattern: /(?:像被电击了一般|如遭电击)/gu,
    description: '过度使用的表达：如遭电击',
    replacement: '浑身一震',
    severity: 'warning',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'heart-ash',
    category: 'overused_expression',
    pattern: /心如死灰/gu,
    description: '过度使用的表达：心如死灰',
    replacement: '满心绝望',
    severity: 'warning',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'thunder-strike',
    category: 'overused_expression',
    pattern: /五雷轰顶/gu,
    description: '过度使用的表达：五雷轰顶',
    replacement: '大脑一片空白',
    severity: 'warning',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'needle-seat',
    category: 'overused_expression',
    pattern: /如坐针毡/gu,
    description: '过度使用的表达：如坐针毡',
    replacement: '局促不安',
    severity: 'warning',
    locales: ['zh', 'zh-TW']
  },

  // content_violation
  {
    id: 'chapter-header-num',
    category: 'content_violation',
    pattern: /^[ \t]*第[ \t]*\d+[ \t]*章[^\r\n]*/gmu,
    description: '检查版式：数字章节头',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'chapter-header-cn',
    category: 'content_violation',
    pattern: /^[ \t]*第[一二三四五六七八九十百千]+章[^\r\n]*/gmu,
    description: '检查版式：中文数字章节头',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'chapter-header-md',
    category: 'content_violation',
    pattern: /^#{1,3}[ \t]*第.+章[^\r\n]*/gmu,
    description: '检查版式：Markdown章节头',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'chapter-header-stray',
    category: 'content_violation',
    pattern: /^[ \t]*第?[ \t]*章[ \t]*$/gmu,
    description: '检查版式：孤立章节字头',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },

  // format_violation
  {
    id: 'md-separator',
    category: 'format_violation',
    pattern: /^[ \t]*(?:---+|\*\*\*+|___+)[ \t]*$/gmu,
    description: '检查版式：Markdown分隔线',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'en', 'zh-TW', 'ja']
  },
  {
    id: 'md-header-prefix',
    category: 'format_violation',
    pattern: /^#{1,3}[ \t]+/gmu,
    description: '检查版式：Markdown标题前缀',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'en', 'zh-TW', 'ja']
  },
  {
    id: 'md-bold',
    category: 'format_violation',
    pattern: /\*\*([^*]+)\*\*/gu,
    description: '检查版式：加粗',
    replacement: '$1',
    severity: 'error',
    locales: ['zh', 'en', 'zh-TW', 'ja']
  },

  // physical_impossibility
  {
    id: 'knee-desk',
    category: 'physical_impossibility',
    pattern: /膝盖(?:顶|抵)着桌沿/gu,
    description: '核对动作：膝盖顶着桌沿',
    replacement: '大腿抵着桌沿',
    severity: 'warning',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'fist-palm',
    category: 'physical_impossibility',
    pattern: /攥(?:着)?拳打手心/gu,
    description: '核对动作：攥拳打手心',
    replacement: '紧紧攥着拳头',
    severity: 'warning',
    locales: ['zh', 'zh-TW']
  }
];

const VERNACULAR_DISCIPLINE_REPLACEMENTS: readonly [RegExp, string][] = [
  [/臀腿交界(?:处)?/gu, '屁股和大腿交界处'],
  [/左臀(?:部|峰|瓣|肉|尖)?/gu, '左半边屁股'],
  [/右臀(?:部|峰|瓣|肉|尖)?/gu, '右半边屁股'],
  [/(?:两|双)(?:片|瓣|团|侧|边)臀(?:部|峰|肉|瓣|尖)?/gu, '两边屁股'],
  [/半(?:边|片|瓣)臀(?:部|峰|肉|瓣|尖)?/gu, '半边屁股'],
  [/(?:双|两|后)臀(?:部|峰|瓣|肉|尖)?/gu, '屁股'],
  [/臀沟/gu, '屁股缝'],
  [/臀(?:部|峰|肉|瓣|尖|儿)?/gu, '屁股'],
  [/褪[去下]衣物/gu, '脱掉衣服'],
  [/褪[去下](长裤|裤子|外裤|内裤)/gu, '脱下$1'],
  [/(?:裸露的皮肤|裸露的肌肤|光洁的肌肤|粉嫩的肌肤)/gu, '光着的皮肉'],
  [/(?:两边)+屁股/gu, '两边屁股'],
  [/(?:半边)+屁股/gu, '半边屁股'],
  [/屁股(?:的)?屁股/gu, '屁股'],
  [/屁股(?:屁股)+/gu, '屁股'],
];

const VERNACULAR_DISCIPLINE_REPLACEMENTS_TW: readonly [RegExp, string][] = [
  [/臀腿交界(?:處|处)?/gu, '屁股和大腿交界處'],
  [/左臀(?:部|峰|瓣|肉|尖)?/gu, '左半邊屁股'],
  [/右臀(?:部|峰|瓣|肉|尖)?/gu, '右半邊屁股'],
  [/(?:兩|两|雙|双)(?:片|瓣|團|团|側|侧|邊|边)臀(?:部|峰|肉|瓣|尖)?/gu, '兩邊屁股'],
  [/半(?:邊|边|片|瓣)臀(?:部|峰|肉|瓣|尖)?/gu, '半邊屁股'],
  [/(?:雙|双|兩|两|後|后)臀(?:部|峰|瓣|肉|尖)?/gu, '屁股'],
  [/臀[溝沟]/gu, '屁股縫'],
  [/臀(?:部|峰|肉|瓣|尖|兒|儿)?/gu, '屁股'],
  [/褪[去下]衣物/gu, '脫掉衣服'],
  [/褪[去下](長褲|长裤|褲子|裤子|外褲|外裤|內褲|内裤)/gu, '脫下$1'],
  [/(?:裸露的皮膚|裸露的皮肤|裸露的肌膚|裸露的肌肤|光潔的肌膚|光洁的肌肤|粉嫩的肌膚|粉嫩的肌肤)/gu, '光著的皮肉'],
  [/(?:兩邊|两边)+屁股/gu, '兩邊屁股'],
  [/(?:半邊|半边)+屁股/gu, '半邊屁股'],
  [/屁股(?:的)?屁股/gu, '屁股'],
  [/屁股(?:屁股)+/gu, '屁股'],
];

/** Replace formal buttocks/undress euphemisms with direct plain vernacular for specs and ledgers. */
export function normalizeVernacularDisciplineText(text: string, locale: 'zh' | 'zh-TW' = 'zh'): string {
  if (!text) return text;
  const rules = locale === 'zh-TW' ? VERNACULAR_DISCIPLINE_REPLACEMENTS_TW : VERNACULAR_DISCIPLINE_REPLACEMENTS;
  let normalized = text;
  for (const [pattern, replacement] of rules) {
    normalized = normalized.replace(pattern, replacement);
  }
  return normalized;
}
