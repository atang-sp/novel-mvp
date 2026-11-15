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
  locales: ('zh' | 'en' | 'zh-TW')[];
}

export const PROSE_RULES: ProseRule[] = [
  // banned_formal_body_terms
  {
    id: 'formal-buttocks',
    category: 'banned_cliche',
    pattern: /臀(?:部|峰|肉|瓣|尖|沟|腿交界|儿)?/gu,
    description: '违规词汇：必须使用“屁股”等直白词汇（拒绝委婉）',
    replacement: '屁股',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'formal-undress',
    category: 'banned_cliche',
    pattern: /褪去(?:衣物|长裤|裤子)/gu,
    description: '违规词汇：必须使用“脱下”等直白动作',
    replacement: '脱下',
    severity: 'warning',
    locales: ['zh', 'zh-TW']
  },

  // banned_cliche
  {
    id: 'cedar-scent',
    category: 'banned_cliche',
    pattern: /[，,]?[^，,。.!！?？\n]*(?:雪松的冷香|雪松味道|淡淡的雪松)[^，,。.!！?？\n]*[，,。.!！?？]?/gu,
    description: '禁用陈词滥调：雪松的冷香',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'ritual-simile',
    category: 'banned_cliche',
    pattern: /(?:像|如同|仿佛)某种仪式/gu,
    description: '禁用陈词滥调：像某种仪式',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'verdict-simile',
    category: 'banned_cliche',
    pattern: /像[^，,。.]*判决书/gu,
    description: '禁用陈词滥调：像...判决书',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'death-god',
    category: 'banned_cliche',
    pattern: /宛如死神降临/gu,
    description: '禁用陈词滥调：宛如死神降临',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'air-frozen',
    category: 'banned_cliche',
    pattern: /空气(?:仿佛|似乎|好像)凝固/gu,
    description: '禁用陈词滥调：空气仿佛凝固',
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
    pattern: /^\s*第\s*\d+\s*章[^\n]*/gmu,
    description: '违规内容：数字章节头',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'chapter-header-cn',
    category: 'content_violation',
    pattern: /^\s*第[一二三四五六七八九十百千]+章[^\n]*/gmu,
    description: '违规内容：中文数字章节头',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'chapter-header-md',
    category: 'content_violation',
    pattern: /^#{1,3}\s*第.+章[^\n]*/gmu,
    description: '违规内容：Markdown章节头',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'zh-TW']
  },

  // format_violation
  {
    id: 'md-separator',
    category: 'format_violation',
    pattern: /^\s*(?:---+|\*\*\*+|___+)\s*$/gmu,
    description: '违规格式：Markdown分隔线',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'en', 'zh-TW']
  },
  {
    id: 'md-header-prefix',
    category: 'format_violation',
    pattern: /^#{1,3}\s+/gmu,
    description: '违规格式：Markdown标题前缀',
    replacement: '',
    severity: 'error',
    locales: ['zh', 'en', 'zh-TW']
  },
  {
    id: 'md-bold',
    category: 'format_violation',
    pattern: /\*\*([^*]+)\*\*/gu,
    description: '违规格式：加粗',
    replacement: '$1',
    severity: 'error',
    locales: ['zh', 'en', 'zh-TW']
  },

  // physical_impossibility
  {
    id: 'knee-desk',
    category: 'physical_impossibility',
    pattern: /膝盖(?:顶|抵)着桌沿/gu,
    description: '物理不可能：膝盖顶着桌沿',
    replacement: '大腿抵着桌沿',
    severity: 'warning',
    locales: ['zh', 'zh-TW']
  },
  {
    id: 'fist-palm',
    category: 'physical_impossibility',
    pattern: /攥(?:着)?拳打手心/gu,
    description: '物理不可能：攥拳打手心',
    replacement: '紧紧攥着拳头',
    severity: 'warning',
    locales: ['zh', 'zh-TW']
  }
];
