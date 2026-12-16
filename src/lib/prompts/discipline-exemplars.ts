import type { Locale } from './types'
import { classifyVariationOptions } from '../discipline-variation'

/**
 * Anchor passages for the punishment segment, keyed by the punisher's emotional register.
 *
 * Why: adjectives like "要有压迫感" barely move a model, a concrete passage in the target voice does. Each
 * exemplar demonstrates one register (how this person talks, what they do with silence, how shame is staged)
 * without a counting / "state-the-rule-then-hit" checklist.
 *
 * Maintenance:
 * - These are starter passages. Replace or extend them with your own best published paragraphs; keep each
 *   to roughly 200-350 characters and one register per entry.
 * - Rules are per language, so locales are independent. Only `zh` is seeded; other locales simply get no
 *   exemplar until someone writes native ones (do not machine-translate: the voice would not survive).
 * - People, gender, forms of address and narrative person in the exemplars are deliberately generic. The
 *   prompt tells the model to follow the story for those and to copy nothing but rhythm and texture.
 */
export interface DisciplineExemplar {
  id: string
  /** Matches an option id of the `tone` variation pool. */
  tone: string
  /** One line for maintainers: what this passage is meant to teach. */
  demonstrates: string
  text: string
}

const ZH_EXEMPLARS: readonly DisciplineExemplar[] = [
  {
    id: 'zh-rage',
    tone: 'rage',
    demonstrates: '暴怒：短促的命令句、拍桌子的声响、不给人躲闪的余地，羞耻来自被当面勒令。',
    text: '“再说一遍。”她把戒尺拍在桌面上，那一声炸得他肩膀一缩。“你把刚才那句话再说一遍，看着我说。”他嘴唇动了动，没出声。“裤子，现在，脱。”她连他的脸都没再看。他的手在皮带扣上停了两秒，扣舌弹开的那声脆响，在安静的屋里难听得要命。裤子堆到膝弯，他还死死攥着衬衫下摆往下拽，想遮住点什么。“手拿开。”戒尺尖在他手背上敲了一下。他松了手，光着屁股站在那里，冷气贴在腿根上，羞得连脖子都红透了。第一下落下来，他整个人往前一窜，又被她一把按回桌沿：“躲？我让你躲了吗？”',
  },
  {
    id: 'zh-cold',
    tone: 'cold',
    demonstrates: '冷处理：用拖长的沉默和公事公办的语气制造恐惧，疼痛迟半拍才炸开。',
    text: '她没有抬头。笔尖划过文件的沙沙声持续了将近十分钟，他站在桌前，后背的衬衫一点点被汗浸透。“规矩你记得。”她终于开口，平得像在念一份报表，“自己来。”没有吼，没有拍桌子，这反而让他更怕。他解开裤腰，把裤子连同内裤一起拉到膝弯，光着屁股俯下去，脸烫得像要烧起来。她放下笔，起身，绕到他身后，脚步很轻。木尺碰到皮肉的第一下，他先听见脆响，疼是隔了半拍才炸开的。“嗯。”她只应了一个字，像在确认一个数字，然后又是一下，落在刚才那一道旁边，不偏不倚。',
  },
  {
    id: 'zh-disappointed',
    tone: 'disappointed',
    demonstrates: '失望痛心：不用刑具、不高声，用“她本来愿意放过你”的落差让人难受，沉默比责骂重。',
    text: '她没有去拿尺子。她只是看着他，看了很久，久到他先垂下了眼。“我今天本来想，你要是肯说实话，这事就算了。”她的声音很低，“你让我等了三天。”他喉咙一紧，想辩解，她抬手止住了：“不用说了。把裤子脱了，趴到沙发扶手上。”他照做，手抖得连扣子都解不利索，裤子拉到膝弯，光着屁股趴下去，脸埋进抱枕里。第一下巴掌落下来，不重，却结结实实，是那种一下就让人听出她有多失望的力道。第二下，第三下，她一句话都没再说，只有掌心拍在皮肉上的声音，一下一下，比任何责骂都难受。他咬着抱枕，眼泪洇湿了一小片。',
  },
  {
    id: 'zh-sarcastic',
    tone: 'sarcastic',
    demonstrates: '讥讽：把对方自己说过的话拿来当刀，羞耻感来自被点名、被围观式地挖苦。',
    text: '“哟，这就是你说的‘绝对没问题’？”她把打印出来的聊天记录往他面前一推，纸角刮过桌面，“念给我听，第三行，大声点。”他念到一半，声音就散了。“继续啊，怎么不念了？刚才不是挺能说的。”她拿起藤条，在掌心里轻轻掂了掂，“裤子脱了，光屁股趴上去。要我帮你，还是你自己有手？”他红着脸解开裤腰，每一个动作的声响都被她看在眼里。趴下去的时候，她用藤条尖在他屁股上点了点：“就这儿。别乱动，打偏了算你的。”下一秒，一道火辣辣的横线烙了上去。',
  },
  {
    id: 'zh-calm',
    tone: 'calm',
    demonstrates: '平静克制：把事实一件件摆平，不加形容词，“不赶时间”本身就是压迫。',
    text: '“坐。”她指了指椅子，自己也坐了下来。屋里很静，墙上的钟走得清清楚楚。她把事情从头到尾复述了一遍，不加一个形容词，哪一天，哪一句话，哪一处他以为没人发现的地方。他一次也没敢打断。“你认不认？”“……认。”“好。”她站起来，从抽屉里取出那把戒尺，放在桌上，“裤子脱了，趴过来。我不吼你，也不赶时间，我们慢慢来。”这句话比任何呵斥都让他腿软。他站起来脱了裤子，光着屁股趴在桌沿上，听见她不紧不慢地走到身后，尺子贴上皮肉，停住，像是在丈量。那几秒钟，比之后的任何一下都长。',
  },
  {
    id: 'zh-weary',
    tone: 'weary',
    demonstrates: '无奈疲惫：叹气里带着“这是第几次了”，严厉和不忍同时存在，但不因心软而降级。',
    text: '她叹了口气，是那种从胸腔最深处压出来的叹气。“我真的不想再打你了。”她把戒尺放到桌上，手指按着眉心，“可上个月你也是这么保证的。”他没有接话，因为他知道没法接。“去，自己把裤子脱了。”她没有看他，仿佛看着就更难下手，“你一次次这样，我也不好受。”他趴下去，光着屁股，凉意一层层爬上来，听见她重新拿起尺子的声音，隔了很久，那一下才落下来。比他想的重，因为她说得对，这已经是第三次。第二下紧跟着落下来，他才明白：她的无奈，从来不是心软的理由。',
  },
]

export const DISCIPLINE_EXEMPLARS: Partial<Record<Locale, readonly DisciplineExemplar[]>> = {
  zh: ZH_EXEMPLARS,
}

function hashText(value: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

/**
 * Picks the exemplar whose register matches the spec's tone; if the tone is unknown, falls back to a stable
 * pick derived from the spec so the same chapter plan always gets the same anchor.
 */
export function selectDisciplineExemplar(
  locale: Locale,
  spec: { tone?: string; lectureAngle?: string; trigger?: string; implement?: string },
): DisciplineExemplar | undefined {
  const pool = DISCIPLINE_EXEMPLARS[locale]
  if (!pool || pool.length === 0) return undefined
  const toneIds = classifyVariationOptions('tone', spec.tone || spec.lectureAngle)
  const matched = pool.find(exemplar => toneIds.includes(exemplar.tone))
  if (matched) return matched
  return pool[hashText(`${spec.trigger ?? ''}|${spec.implement ?? ''}`) % pool.length]
}
