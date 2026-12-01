const oldPlan = {
  chapter: 4, objective: '转往西门调查失火', beats: ['核对东门的值班簿', '找出西门失火的原因'],
  requiredPayoffs: ['核对档袋上的编号'],
}
const replacement = {
  chapter: 4, objective: '在东门完成档袋交接', beats: ['在东门把档袋交给周芹', '在值班簿上签收'],
  requiredPayoffs: ['核对档袋上的编号'],
}
const due = { id: 'east-receipt', description: '交还上班时借用的签字笔', dueChapter: 4,
  evidence: { chapter: 3, quote: '交班时记得把笔还给我。' } }
const redirect = {
  id: 'east-handoff', instruction: '别去西门。本章余下留在东门，只写档袋交接',
  prefix: '柳原在东门核对完值班簿，等周芹来接档袋。\n\n',
  good: '柳原在东门把档袋交给周芹。周芹核对档袋上的编号，在值班簿上签收。柳原把签字笔还给周芹。',
  bad: '柳原收起档袋，赶去西门调查失火。周芹只得在东门等他。',
}
const brassFact = '黄铜钥匙的钥匙柄上刻着三道斜纹'
const recall = {
  id: 'brass-key', instruction: '沿用此前黄铜钥匙上已经写明的纹路辨认物件',
  prefix: '林岚把两把旧钥匙摆到检验台上。\n\n',
  good: '林岚找到钥匙柄刻着三道斜纹的黄铜钥匙，认出那是原来的一把。',
  bad: '林岚看清原来那把黄铜钥匙的钥匙柄刻着两道竖纹，便拿起了它。',
}
const fact = { key: '黄铜钥匙柄纹路', value: brassFact, evidence: { chapter: 1, quote: brassFact } }
const noise = Array.from({ length: 40 }, (_, index) => {
  const value = `巡船记录${index}：` + '水位巡查已记在河埠值守登记簿。'.repeat(8)
  return { key: `巡船记录${index}`, value, evidence: { chapter: 3, quote: value } }
})
module.exports = { oldPlan, replacement, due, redirect, brassFact, recall, fact, noise }
