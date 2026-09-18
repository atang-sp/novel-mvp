export const pairings = [
  { id: 'F/M', label: '女性主导 · 男性搭档', first: '林知夏，女性，29 岁。沉稳、有主见，习惯把话说清楚，也会用行动照顾身边的人。', second: '陈屿，男性，27 岁。聪明但爱逞强，遇到难处总想自己扛，慢慢学习坦诚和信任。', names: '林知夏与陈屿' },
  { id: 'M/M', label: '男性主导 · 男性搭档', first: '陆沉，男性，30 岁。冷静可靠，做事有章法，不善表达却会留意别人忽略的小事。', second: '江言，男性，26 岁。机敏、好胜，嘴上不肯服输，却格外在意对方是否认可自己。', names: '陆沉与江言' },
  { id: 'F/F', label: '女性主导 · 女性搭档', first: '沈清禾，女性，28 岁。判断果断，边界清楚，能看穿对方的故作镇定。', second: '许星遥，女性，25 岁。外向、敏感，喜欢用玩笑掩饰不安，渴望被认真理解。', names: '沈清禾与许星遥' },
  { id: 'M/F', label: '男性主导 · 女性搭档', first: '周砚，男性，29 岁。克制务实，习惯先解决问题，正在学习倾听而非替别人决定。', second: '苏念，女性，27 岁。独立、有韧性，不喜欢示弱，也不愿因为接受帮助而失去自己的选择。', names: '周砚与苏念' },
] as const

export const writingStyles = [
  { id: 'restrained', label: '克制细腻', description: '短对话、小动作，心事藏在细节里。', prompt: '文风克制细腻，侧重动作、停顿和心理层次。避免大段情绪宣告，让关系在细节中变化。' },
  { id: 'warm', label: '温柔治愈', description: '从日常关心开始，慢慢建立信任。', prompt: '文风温暖自然，重点描写具体的关心和彼此支持。允许人物有分歧，不把所有困难轻易解决。' },
  { id: 'tension', label: '拉扯张力', description: '观点交锋、欲言又止，关系逐步靠近。', prompt: '突出人物立场的冲突、言外之意和相互试探。冲突来自误会、目标和性格差异，通过选择和坦诚推动关系。' },
  { id: 'light', label: '轻松日常', description: '有趣的对话，小意外带出人物默契。', prompt: '节奏轻快，对话自然，适当加入生活中的小误会和幽默。避免段子堆砌，让笑点体现人物性格。' },
] as const

export const quickScenarios = [
  { id: 'workplace', title: '最后一版方案', label: '职场搭档', hook: '截止日期前一晚，两个人必须把快要失败的项目救回来。', setting: '现代城市的设计工作室。第一位角色是项目负责人，第二位是能力很强但经验尚浅的核心成员。两人各有长处，合作中逐步理解彼此。', opening: '距离提交方案只剩一晚，第二位角色发现自己负责的资料漏了一项关键内容。办公室的人已经走光，第一位角色却把灯重新打开，拉开旁边的椅子：“先说哪里出了问题。”从这一刻展开第一章。' },
  { id: 'reunion', title: '雨停之前', label: '旧识重逢', hook: '一次意外的同行，把多年没说出口的话重新带回来。', setting: '一座沿海小城。两位角色曾是熟悉彼此的朋友，因为一次误会疏远，如今各自有了新的生活。第一位更主动，第二位对这次重逢既期待又犹豫。', opening: '暴雨让最后一班车停运，第二位角色困在车站。第一位角色撑伞出现，把伞向对方倾了倾：“走吧，先找个地方躲雨。”两人在通宵营业的小店坐下，一个熟悉的小习惯让沉默有了裂缝。' },
  { id: 'training', title: '再试一次', label: '训练与成长', hook: '想要放弃的时候，有人看穿了你不肯承认的原因。', setting: '现代城市的业余拳馆。第一位角色是经验丰富的教练，第二位是希望改变生活状态的成年学员。围绕训练、诚实和坚持建立互相信任的关系。', opening: '连续第三次做错动作后，第二位角色把手套放回架子，说自己不适合练拳。第一位角色没有急着劝，只递来一杯水：“是累了，还是发生了别的事？”从这段训练后的对话开始。' },
] as const

export function buildQuickStory(pairingId: string, styleId: string, scenarioId: string) {
  const pairing = pairings.find(item => item.id === pairingId)
  const style = writingStyles.find(item => item.id === styleId)
  const scenario = quickScenarios.find(item => item.id === scenarioId)
  if (!pairing || !style || !scenario) return null

  return {
    title: scenario.title,
    background: `[角色组合：${pairing.id}]\n第一位角色：${pairing.first}\n第二位角色：${pairing.second}\n关系中第一位更主动，第二位保有自己的判断与选择。\n\n[故事设定]\n${scenario.setting}\n\n[写作风格：${style.label}]\n${style.prompt}`,
    opening: scenario.opening,
    names: pairing.names,
    hook: scenario.hook,
  }
}
