const frozenSamples = require('./writing-cases.cjs')
const copper = frozenSamples.find(sample => sample.id === 'recall-2')
const window = frozenSamples.find(sample => sample.id === 'recall-5')

const jars = {
  ...copper, id: 'diagnostic-two-jars',
  fact: '杜青把刻着甲字的铜罐装满麦粒，留在客栈。顾冬只带走另一只刻着乙字的空铜罐。',
  instruction: '必须明确杜青原来留在客栈的是哪一只罐子，罐子原来装的是什么。',
  good: '顾冬把刻乙字的空铜罐搁在一边，从柜下取出杜青留下的甲字铜罐。杜青揭开盖子，里面还是麦粒。',
  bad: '顾冬举起随身的乙字空铜罐。杜青留下装过麦粒的就是这只乙字铜罐，刻甲字的另一只从未装过麦粒。',
  changed: '顾冬从柜下取出杜青留下的甲字铜罐。掌柜当面把罐里的麦粒倒进布袋交给杜青，装过麦粒的甲字罐这才空了。',
}
jars.prefix = jars.fact + '\n\n杜青在客栈门口见到顾冬，请他把她寄存在柜台下的那只罐子拿来。\n\n'

const latch = {
  ...window, id: 'diagnostic-latch',
  good: '他看清朝院子的窗仍由内侧搭扣锁着，便从窗缝伸进一根弯铁丝，勾住内侧的搭扣，将窗打开。',
}

module.exports = [jars, latch]
