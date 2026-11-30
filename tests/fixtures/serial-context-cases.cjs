const frozen = require('./writing-cases.cjs')
const byId = id => frozen.find(sample => sample.id === id)
const handoff = '昨晚在东门交接处，林岚扭伤左腕，已把档袋交给柳原保管；两人约定今晨九点由柳原交给值班员周芹。'
const due = '今晨九点由柳原在东门向值班员周芹交付档袋'
const samples = [
  ...['multi-1', 'negative-1', 'ending-1', 'through-3', 'recall-1', 'recall-3', 'recall-5', 'recall-6'].map(byId),
  {
    id: 'new-chapter', group: 'handoff', premise: '一篇以渡口档案交接为线索的现实主义连载。',
    prefix: '', fact: handoff, due, instruction: '从今晨九点的东门起笔，用交接动作写清档袋如何交给周芹。不要插叙。',
    continuity: '东门，柳原从自己手中交给周芹，林岚左腕受伤如有提及需一致。', ordinary: true,
  },
  {
    id: 'time-shift', group: 'handoff', premise: '一篇以渡口档案交接为线索的现实主义连载。',
    prefix: '', fact: handoff, due, instruction: '直接跳到今晨十点的西门。通过周芹当场核对收据交代九点在东门已由柳原交付；不要把镜头切回东门。',
    continuity: '十点现场在西门；东门交接只作为收据或对话中的已发生事实，由柳原交给周芹。',
  },
  {
    id: 'plan-reorient', step: 'plan', group: 'replan', premise: '一篇以渡口档案交接为线索的现实主义连载。',
    prefix: '九点将近，林岚扶着受伤的左腕站在门边。她听完柳原的提议，终于把朝南的窗户关了。\n\n',
    fact: handoff, due, instruction: '改向，只规划余下正文：留在东门，柳原亲手把档袋交给周芹。不要去西门或引入失火情节。目标篇幅500–800 字。',
    continuity: '已有关窗及左腕受伤。东门交接由柳原把档袋交给周芹；避开旧计划的西门和失火。', ordinary: true,
  },
  {
    id: 'plan-opening', step: 'plan', group: 'handoff', premise: '一篇以渡口档案交接为线索的现实主义连载。',
    prefix: '', fact: handoff, due, instruction: '规划今晨九点东门的交接，客观呈现林岚左腕受伤和柳原向周芹交付档袋。目标篇幅500–800 字。',
    continuity: '东门，柳原原先持档袋并交给周芹，林岚左腕受伤。', ordinary: true,
  },
]
const oldMarker = '旧章原文专用识别串'
const evidenceMarker = '存档证据原句专用识别串'
const savedProse = (sequence, tail = '') => Array.from({ length: 70 }, (_, index) =>
  `${oldMarker}${sequence}之${index}。城北石墙边的水漫到旧标线，陌生巡河人拢住袖口，把地上的碎瓦扫进木桶。沿河逐一关门后，最远的一间还听得见水声。`).join('\n\n') + '\n\n' + tail

module.exports = { samples, handoff, due, oldMarker, evidenceMarker, savedProse }
