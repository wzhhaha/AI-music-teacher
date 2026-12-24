// 粤语：汉字 → 粤拼（to-jyutping，会看上下文分辨多音字）。繁体、简体歌词都能用。
import { customize, getJyutpingList } from 'to-jyutping'
import type { Word } from '../words'
import { mark, type Piece, type Reader } from './types'

// 下面几张表只写繁体，简体写法用这张对照表换出来：一繁一简成对写
const SIMP = new Map('為为價价會会兒儿幾几劃划醫医廠厂嚇吓聽听壞坏嶺岭驚惊撲扑據据撐撑斷断樣样灑洒漲涨癢痒礦矿離离種种勝胜臘腊蔣蒋蘊蕴蠔蚝蠟蜡襪袜購购賊贼贏赢躍跃達达適适釘钉錢钱鏈链鋸锯腎肾寧宁麼么裏里輕轻鑽钻檸柠遠远獨独並并雲云萬万來来見见頭头寫写遊游圓圆變变結结轉转敵敌緣缘覺觉處处於于罰罚靜静標标鎮镇視视愛爱帶带騎骑換换點点畫画掛挂湧涌衝冲纏缠戀恋繫系塗涂賠赔鋪铺歡欢數数盡尽細细東东聲声兩两線线無无撫抚過过彈弹傳传縫缝門门夾夹載载積积漸渐請请訝讶雙双攬揽飄飘與与參参這这裡里鄉乡鄰邻們们誰谁邊边個个囉啰嗎吗從从經经係系總总齊齐剛刚終终許许雖虽論论儘尽縱纵夠够應应該该嘩哗車车學学識识緊紧謂谓淨净鍾钟傾倾計计閒闲靚靓後后媽妈飯饭飲饮講讲沖冲涼凉戲戏尋寻陣阵時时間间遲迟搵揾諗谂記记維维環环銅铜鑼锣灣湾獅狮輪轮廳厅檔档凍冻絲丝蘿萝撻挞風风動动響响開开別别願愿淚泪鐘钟夢梦牽牵紅红塵尘舊旧當当歸归際际護护錯错銘铭懷怀爛烂長长螢萤蟲虫鳥鸟'.match(/../gu)!.map((x) => [...x] as [string, string]))
const simp = (t: string) => [...t].map((c) => SIMP.get(c) ?? c).join('')
const both = (words: string) => words.split(' ').flatMap((w) => (simp(w) === w ? [w] : [w, simp(w)]))

// ---------- 注音 ----------
// 简体字单独出现时，词典会取另一个生僻的读音（离 ci1、坏 pui1）。这些字照繁体读
const AS_TRAD = '為價會兒幾劃醫廠嚇聽壞嶺驚撲據撐斷樣灑漲癢礦離種勝臘蔣蘊蠔蠟襪購賊贏躍達適釘錢鏈鋸腎寧麼裏輕鑽檸'
// 词典读错，或者口语变调和唱法不同的：[字, 读音, 出现在哪些词里]
const FIX: [string, string, string][] = [
  ['行', 'haang4', '慢慢行 向前行'], ['行', 'hang4', '前行 遠行 獨行 並行 行星 行雲 行囊'],
  ['重', 'cung4', '千重 萬重 重來 重遇 重拾 重返 重見 重回 重頭 重寫 重燃 重遊 重投 重提 重圓'],
  ['為', 'wai4', '變為 結為 合為 轉為 為伴 為家 為敵'], ['分', 'fan6', '緣分 福分'], ['覺', 'gaau3', '一覺 一覺醒來'], ['覺', 'gok3', '一覺得'],
  ['處', 'cyu3', '處'], ['處', 'cyu5', '相處 共處 獨處 處理 處於 處身 處境 處世 處女 處分 處置 處罰 處事'],
  ['到', 'dou2', '聽到 睇到 做到 聽得到 睇得到 做得到'], ['倒', 'dou3', '倒流'], ['晚', 'maan5', '聽晚'],
  ['醒', 'sing2', '醒來 提醒'], ['生', 'sang1', '半生 此生'], ['坐', 'co5', '坐'], ['坐', 'zo6', '靜坐 打坐 坐立 坐落 坐標 坐鎮 坐視'],
  ['上', 'soeng5', [...'愛合戴帶踏登送騎換跟撲惹添點畫寫刻印掛湧衝纏戀升步繫塗坐吻拉推奔插抹賠套放跨躍撞沾鋪'].map((c) => c + '上').join(' ') + ' 喜歡上'],
  ['數', 'sou2', '數不清 數不盡 數星星 數住 數著 數着 細數'], ['散', 'saan3', '分散 各散 各散東西'],
  ['聲', 'seng1', '一聲 兩聲 幾聲 每聲 把聲'], ['聲', 'sing1', '聲線 把聲音'], ['名', 'ming4', '無名'], ['平', 'ping4', '撫平'],
  ['返', 'faan1', '返'], ['返', 'faan2', '重返 往返 返回 折返 返照 不返 一去不返 忘返'], ['嚟', 'lei4', '嚟 返嚟 出嚟 過嚟'],
  ['彈', 'taan4', '彈結他 彈吉他 彈奏'], ['傳', 'cyun4', '傳奇'], ['轉', 'zyun3', '打轉 轉圈 兜兜轉轉'], ['縫', 'fung6', '縫隙 裂縫 門縫 夾縫'],
  ['禁', 'gam1', '不禁 禁不住 情不自禁'], ['載', 'zoi2', '千載 十載 多載 半載 三載 五載'], ['量', 'loeng4', '思量'], ['累', 'leoi5', '累積 積累'],
  ['輕', 'hing1', '輕輕'], ['慢', 'maan6', '慢慢'], ['漸', 'zim6', '漸漸'], ['靜', 'zing6', '靜靜'], ['刻', 'hak1', '一刻 深刻'],
  ['請', 'cing2', '請'], ['請', 'ceng2', '請客 請假'], ['訝', 'ngaa6', '訝 驚訝'], ['眸', 'mau4', '眸 眼眸 回眸 雙眸 明眸'], ['攬', 'laam2', '攬 攬住'],
  ['著', 'zoek6', '瞓著'], ['着', 'zoek6', '瞓着'], ['泊', 'bok6', '飄泊 漂泊'], ['與', 'jyu6', '參與'], ['舍', 'se3', '宿舍'],
  ['呢', 'ni1', '呢度'], ['這', 'ze5', '這麼 這樣 這裏 這裡'], ['啦', 'laa1', '啦啦 啦啦啦'],
  ['里', 'lei5', '公里 千里 萬里 百里 十里 里程 故里 鄉里 鄰里'],
]
// 只有简体才有的合并字：同一个字对应繁体两个字，读音不同
const MERGED: [string, string, string][] = [
  ['只', 'zek3', '一只 两只 几只 三只 半只 每只'], ['松', 'sung1', '放松 轻松 松开 松手'], ['郁', 'wat1', '忧郁 抑郁 郁闷'],
  ['舍', 'se2', '不舍 舍得 舍不得 割舍 难舍 舍弃'], ['尽', 'zeon2', '尽管 尽量 尽快'], ['干', 'gon3', '干什么 干吗 能干 才干 树干'],
]
const base = (t: string) => getJyutpingList(t).map(([c, r]) => [c, r ?? ''])
const entries = new Map<string, string>()
for (const c of AS_TRAD) entries.set(simp(c), base(c)[0][1])
for (const [c, r, words] of [...FIX, ...MERGED]) {
  for (const w of words.split(' ')) {
    const reading = base(w).map(([x, old]) => (x === c ? r : old)).join(' ')
    for (const form of both(w)) entries.set(form, reading)
  }
}
const lookup = customize(entries).getJyutpingList

// ---------- 难音 ----------
// 越靠前越难；同时有几个时最多留两个，按出现的先后排
const HARDS: [string, RegExp][] = [['eoi', /eoi/], ['yu', /yu/], ['ng', /\bng/], ['entp', /p\d/], ['ent', /[tk]\d/], ['oe', /oe/], ['mm', /[aeiou]m\d/]]
function hard(r: string, common = false): string[] {
  const found = HARDS.flatMap(([k, re]) => (re.test(r) ? [{ k, at: r.search(re) }] : []))
  // oe 和 -m 到处都有，只在没有更难的音、也不是最常用的词（咁樣、今晚）时才提示
  const main = found.filter((x) => x.k !== 'oe' && x.k !== 'mm')
  if (!main.length && (common || /\bgam\d/.test(r))) return []
  return (main.length ? main : found).slice(0, 2).sort((a, b) => a.at - b.at).map((x) => x.k)
}

/** 用户或 AI 改过的粤拼：统一写法，并重新找难音。 */
export function yueFrom(jyutping: string): Pick<Word, 'r' | 'h'> {
  const r = jyutping.normalize('NFKC').toLowerCase().replace(/[^a-z1-6]+/g, ' ').replace(/([1-6])(?=[a-z])/g, '$1 ').trim()
  const h = hard(r)
  return h.length ? { r, h } : { r }
}

// ---------- 切词 ----------
// 词性只标封闭词类。这里的多字词同时用来切词
const POS = new Map(Object.entries({
  代词: '我 你 佢 他 她 它 妳 您 我哋 你哋 佢哋 人哋 我們 你們 他們 她們 它們 自己 大家 彼此 誰 邊個 邊度 呢個 呢度 呢啲 嗰個 嗰度 嗰啲 乜嘢 咩嘢 甚麼 什麼 ' +
    '點樣 咁樣 怎樣 怎麼 這 那 哪 這個 那個 這些 那些 這樣 那樣 這裏 這裡 那裏 那裡 哪裏 哪裡 此',
  助词: '嘅 咗 的 了 着 著 晒 啦 呀 啊 喇 㗎 吖 囉 喎 噃 啩 嘛 嗎 吧 咩 啫 哋',
  介词: '喺 在 從 由 向 被 為 為了 為咗 於 同',
  副词: '又 就 都 也 亦 仲 再 很 太 最 更 唔 不 未 已 只 已經 只係 只是 永遠 慢慢 常常 總是 曾經 一直 一起 一齊 漸漸 偷偷 剛剛 忽然 突然 終於 始終 從未 仍 仍然 依然 非常 十分 似乎 也許 或許',
  连词: '如果 但 但係 但是 因為 所以 雖然 即使 就算 或者 而且 不過 假如 若 若果 除非 無論 不論 儘管 然而 倘若 縱使 縱然 定係 同埋 而',
  助动词: '肯 會 能 能夠 可以 應該 敢',
  叹词: '唉 噢 哎 哎呀 嘩',
}).flatMap(([p, words]) => both(words).map((w) => [w, p])))
// 系统分词不认识的粤语词
const WORDS = both(
  '尾班船 尾班車 學識 唔係 唔好 唔使 唔該 唔通 唔知 唔慌 唔緊要 冇所謂 有冇 係咪 淨係 梗係 真係 返嚟 返去 出嚟 入嚟 入去 落嚟 落去 上嚟 過嚟 起嚟 屋企 鍾意 傾偈 傾計 得閒 ' +
  '靚仔 靚女 叻仔 傻仔 傻女 傻傻 細路 後生 後生仔 阿媽 阿嫲 老豆 家姐 大佬 細佬 女仔 男仔 食飯 食嘢 飲嘢 做嘢 講嘢 瞓覺 瞓醒 瞓著 瞓着 沖涼 拍拖 拖手 嗌交 行街 睇戲 搭車 坐車 過海 ' +
  '聽日 尋日 琴日 噚日 聽晚 琴晚 尋晚 噚晚 聽朝 而家 依家 宜家 家陣 嗰陣 嗰陣時 嗰時 嗰日 嗰晚 嗰年 呢晚 呢刻 呢世 陣間 成日 成世 成晚 朝早 晚黑 夜晚黑 ' +
  '遲啲 早啲 多啲 少啲 好啲 快啲 好耐 咁多 咁耐 幾多 幾耐 有啲 點解 點知 點算 先至 仲有 好彩 搵到 見到 睇到 聽到 睇見 諗起 諗住 攞住 掛住 緊記 放低 留低 坐低 剩低 企喺 入面 心上 ' +
  '維港 旺角 中環 銅鑼灣 獅子山 的士 小巴 天星小輪 茶餐廳 大排檔 凍檸茶 絲襪奶茶 菠蘿包 蛋撻 ' +
  // 书面语里系统也常拆错的
  '再見 風中 雨中 月下 生命中 動人 重來 響起 日出 日落 總有一天 終有一天 一瞬間 緊緊 分開 走開 道別 吻別 情願 變老 淚光 淚痕 無助 無悔 無憾 無言 無盡 無邊 聲線 心聲 琴聲 鐘聲 飄泊 飄落 遠去 夢醒 ' +
  '牽掛 找尋 紅塵 風雨 風霜 舊日 當晚 日後 前路 歸途 轉角 天際 守護 徬徨 彷徨 錯失 銘記 忘懷 海枯石爛 天長地久 螢火蟲 小鳥 萬水千山')
// 数词 + 量词算一个词。量词后面连着这些字时，其实是别的词：一天空、一點頭
const COUNT = '(?!半夜)[第每]?[一二兩两三四五六七八九十百千萬万幾几半]+(?:(?:[次個个秒句晚啲隻份杯段])|只(?![要有想為为是係系能會会可願愿])|[日天](?![空地使堂生真涯邊边氣气際际常子後后出落光])|聲(?!音|線)|声(?!音|线)|年(?![輕轻少紀纪代華华])|步(?!伐)|夜(?![空深裏裡里幕]))'
// 忍唔住、做得到、得唔得
const CANNOT = '[做聽听睇見见搵揾留忍頂顶捱撐撑]得[到住]|(?![我你佢他她哋們们都也又就仲先但])\\p{Script=Han}唔[到住得]'
const COUNTED = RegExp(`^${COUNT}$`, 'u')
const CUT = RegExp(`一([天日夜晚次步點点聲声個个年句段片滴])\\1|${COUNT}|${CANNOT}|${[...POS.keys(), ...WORDS].filter((w) => w.length > 1).sort((a, b) => b.length - a.length).join('|')}`, 'gu')
const segmenter = new Intl.Segmenter('zh-HK', { granularity: 'word' })
// 系统分词爱把虚词和旁边的字粘在一起（我想、會為、你的、紧握着），这里拆开；括号里的是真正的词，不拆
const HEAD = new RegExp('^(?:[我你妳他她它](?![國国們们人鄉乡者姓校用方處处界])|[也又肯](?![許许好罷罢門门])|很(?!多)|仍(?![然舊旧])|再(?=[不會会有到去來来做說说看唱走愛爱問问])|都(?=[不會会好有可能去來来是在要說说還还])' +
  '|就(?=[不會会有到應应當当去來来是在把要讓让像])|[會会](?=[為为有到變变說说愛爱去來来是在看跟唱])|想(?=[打死出坐走玩做笑去來来唱看要變变說说穿愛爱睡抱再認认])|[為为](?=[你我他她])|[讓让](?=人))(?=.)', 'u')
const TAIL = /(?<=.)(?:(?<![目別别有似是])的|(?<![執执衣沉土名原顯显])[着著]|(?<![為为罷罢算除極极不得])了|(?<![現现實实自存正內内外所潛潜不何好])在|(?<=中)有|(?<=[愛爱想念給给和與与跟同對对等陪叫問问信])[我你妳他她佢])$/u
function peel(w: string): string[] {
  if (w.length < 2 || POS.has(w)) return [w]
  const head = w.match(HEAD)?.[0]
  if (head) return [head, ...peel(w.slice(head.length))]
  const tail = w.match(TAIL)?.[0]
  return tail ? [...peel(w.slice(0, -tail.length)), tail] : [w]
}

function words(run: string): string[] {
  const out: string[] = []
  const add = (w: string) => {
    const prev = out.at(-1)
    // 单字动词 + 緊/住 连成一个词：等緊、映住。“我住”“人住”里的“住”是动词，不连
    if (/^[緊紧住]$/.test(w) && prev?.length === 1 && prev !== '人' && !POS.has(prev)) out[out.length - 1] += w
    else out.push(w)
  }
  const rest = (s: string) => [...segmenter.segment(s)].forEach((x) => peel(x.segment).forEach(add))
  let at = 0
  for (const m of run.matchAll(CUT)) {
    rest(run.slice(at, m.index))
    add(m[0])
    at = m.index + m[0].length
  }
  rest(run.slice(at))
  return out
}

/** 数字按粤语念：三位以内读成数，更长的（年份、号码）逐位读。 */
function digits(t: string): string {
  const n = t.normalize('NFKC')
  const d = [...n].map((c) => '零一二三四五六七八九'[Number(c)])
  if (n.length > 3 || (n.length > 1 && n[0] === '0')) return d.join('')
  const [one, ten, hundred] = d.reverse()
  if (n.length === 1) return one
  const tens = ten === '零' ? (one === '零' ? '' : '零') : (ten === '一' && !hundred ? '' : ten) + '十'
  return (hundred ? hundred + '百' : '') + tens + (one === '零' ? '' : one)
}

const TOKEN = /(?<space>\s+)|(?<num>\p{Nd}+)|(?<han>\p{Script=Han}+)|(?<sign>[\p{P}\p{S}\p{C}][\p{P}\p{S}\p{C}\p{M}]*)|[^\s\p{Nd}\p{Script=Han}\p{P}\p{S}\p{C}]+/gu
// 这几个字换个读音就是别的意思，读音对得上才标词性
const SURE: Record<string, string> = { 為: 'wai6', 为: 'wai6', 會: 'wui5', 会: 'wui5', 只: 'zi2' }

export const readYue: Reader = (text) => {
  const out: Piece[] = []
  const said = lookup(text).map(([, r]) => r ?? '') // 整句一起查，才能看上下文；一个字对一项
  let at = 0
  for (const m of text.matchAll(TOKEN)) {
    const t = m[0]
    const { space, num, han, sign } = m.groups!
    if (space) {
      if (out.length && m.index + t.length < text.length) out.push(null)
    } else if (sign) out.push(mark(t))
    else if (num) out.push({ t, r: lookup(digits(t)).map(([, r]) => r).join(' '), m: '', p: '数词' })
    else if (!han) out.push({ t, r: '', m: '' })
    else {
      let i = at
      for (const w of words(t)) {
        const own = said.slice(i, (i += [...w].length))
        const r = own.every(Boolean) ? own.join(' ') : ''
        const known = !SURE[w] || SURE[w] === r ? POS.get(w) : undefined
        const p = known ?? (!/^[第每]/.test(w) && COUNTED.test(w) ? '数量' : undefined)
        const h = hard(r, !!p)
        out.push({ t: w, r, m: '', ...(p && { p }), ...(h.length && { h }) })
      }
    }
    at += [...t].length
  }
  return out
}
