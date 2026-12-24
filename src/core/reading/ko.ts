// 韩语注音：按《标准发音法》从拼写算出实际发音，再转成罗马音，并给出词性和难音。
import type { Word } from '../words'
import { MARKS, mark, type Piece, type Reader } from './types'

const ON = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'
const VO = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'
const CO = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'
const RR_ON = 'g kk n d tt r m b pp s ss  j jj ch k t p h'.split(' ')
const RR_VO = 'a ae ya yae eo e yeo ye o wa wae oe yo u wo we wi yu eu ui i'.split(' ')
const RR_CO: Record<string, string> = { ㄱ: 'k', ㄴ: 'n', ㄷ: 't', ㄹ: 'l', ㅁ: 'm', ㅂ: 'p', ㅇ: 'ng' }

/** 双收音：前一个留在原位，后一个可以移到下个音节。 */
const PAIR: Record<string, string> = { ㄳ: 'ㄱㅅ', ㄵ: 'ㄴㅈ', ㄶ: 'ㄴㅎ', ㄺ: 'ㄹㄱ', ㄻ: 'ㄹㅁ', ㄼ: 'ㄹㅂ', ㄽ: 'ㄹㅅ', ㄾ: 'ㄹㅌ', ㄿ: 'ㄹㅍ', ㅀ: 'ㄹㅎ', ㅄ: 'ㅂㅅ' }
/** 收音不接元音时只剩七种读法。 */
const END: Record<string, string> = Object.fromEntries(['ㄱㄲㅋㄳㄺ', 'ㄷㅅㅆㅈㅊㅌㅎ', 'ㅂㅍㅄㄿ', 'ㄴㄵㄶ', 'ㄹㄼㄽㄾㅀ', 'ㅁㄻ', 'ㅇ'].flatMap((g) => [...g].map((c) => [c, g[0]])))
const FORT: Record<string, string> = { ㄱ: 'ㄲ', ㄷ: 'ㄸ', ㅂ: 'ㅃ', ㅅ: 'ㅆ', ㅈ: 'ㅉ' }
const PLAIN: Record<string, string> = Object.fromEntries(Object.entries(FORT).map(([a, b]) => [b, a]))
const PUFF: Record<string, string> = { ㄱ: 'ㅋ', ㄷ: 'ㅌ', ㅂ: 'ㅍ', ㅈ: 'ㅊ' }
const NOSE: Record<string, string> = { ㄱ: 'ㅇ', ㄷ: 'ㄴ', ㅂ: 'ㅁ' }
const STOP: Record<string, string> = { ㄱ: 'stopk', ㄷ: 'stop', ㅂ: 'stopp' }

interface Syl {
  on: string
  vo: string
  co: string
  shut?: string // 实际发音省掉、罗马音仍要写的收音：햇살 读 해쌀，写 haetsal
  soft?: true // 读音变紧，但罗马音按规定不写
  extra?: true // 合成词插入的 ㄴ，在 ㄹ 后面会变成 ㄹ
  tags: string[]
}
const isSyl = (c: string) => c >= '가' && c <= '힣'
function split(c: string): Syl {
  const n = c.charCodeAt(0) - 0xac00
  const on = ON[Math.floor(n / 588)]
  return { on, vo: VO[Math.floor(n / 28) % 21], co: CO[n % 28].trim(), tags: PLAIN[on] ? ['tense'] : [] }
}
const join = (s: Syl) => String.fromCharCode(0xac00 + (ON.indexOf(s.on) * 21 + VO.indexOf(s.vo)) * 28 + CO.indexOf(s.co || ' '))
const roman = (list: Syl[]) =>
  list
    .map((s, i) => {
      const on = s.on === 'ㄹ' && (s.extra || list[i - 1]?.co === 'ㄹ') ? 'l' : RR_ON[ON.indexOf(s.soft ? PLAIN[s.on] : s.on)]
      return on + RR_VO[VO.indexOf(s.vo)] + (RR_CO[s.shut ?? s.co] ?? '')
    })
    .join('')

// ---- 光看拼写推不出来的读音。每条规则匹配到的最后一个字，就是要变的那个字 ----

const HEAD = '(?<![가-힣])'
const TAIL = '(?![가-힣])'
const withCo = (c: string) => Array.from({ length: 399 }, (_, i) => String.fromCharCode(0xac00 + i * 28 + CO.indexOf(c))).join('')
const L = withCo('ㄹ')
const starts = (s: string) => `${HEAD}(?:${s.trim().split(/\s+/).join('|')})`
const rules = (...list: string[]) => list.map((x) => new RegExp(x, 'g'))
const find = (s: string, list: RegExp[]) => new Set(list.flatMap((re) => Array.from(s.matchAll(re), (m) => m.index + m[0].length - 1)))

const TENSE = rules(
  // 固有词合成词
  starts(`눈빛 달빛 별빛 불빛 물빛 금빛 은빛 봄빛 하늘빛 손길 눈길 발길 물길 산길 밤길 꿈길 하늘길 인생길 출근길 퇴근길 갈림길 오솔길 돌담길 물결 숨결 꿈결 잠결 살결 바람결 비단결
    눈동(?=자) 눈송(?=이) 눈사(?=람|태) 눈덩 눈시(?=울) 눈짓 손짓 몸짓 발짓 손가(?=락) 발가(?=락) 손등 발등 손바(?=닥) 발바(?=닥) 손수(?=건) 손버(?=릇) 손재(?=주) 손금 발걸(?=음)
    발자(?=국|취) 물방(?=울) 땀방(?=울) 눈방(?=울) 이슬방(?=울) 물살 물새 물집 밤거(?=리) 밤바(?=다|람) 밤공(?=기) 밤중 한밤중 봄바(?=람) 강바(?=람) 산바(?=람) 신바(?=람) 봄비
    밤비 가을비 겨울비 여름비 봄밤 달밤 눈가(?!리|림|락) 길가(?=에|의|${TAIL}) 강가 창가 물가(?=에|로) 길거(?=리) 꿈자(?=리) 술자(?=리) 일자(?=리) 별자(?=리) 등불 산불 들불 보름달
    초승달 그믐달 술잔 소주잔 술병 술집 빵집 안방 문고(?=리) 아침밥 비빔밥 볶음밥 달동(?=네) 열쇠 용돈 돈벌 장바(?=구니) 잠버(?=릇) 몸값 갈데 쓸데 할데 어릴적 줄넘기 물고(?=기)
    갈대 철새 불길(?!하|한) 글귀 술기(?=운) 봄기(?=운) 방바(?=닥) 땅바(?=닥) 길바(?=닥) 산자(?=락) 들길 들국(?=화) 겨울바(?=다|람) 가을바(?=다|람) 여름바(?=다|람) 하늘가 물병
    손자(?=국) 창살 강줄(?=기) 살갗 봄볕 전등불 가로등불 성냥불`),
  // 汉字词：ㄹ 后面的 ㄷㅅㅈ，以及习惯读紧音的词
  starts(`갈등 갈증 결실 결심 결정 결속 결승 결전 결제 결석 굴절 말세 말살 멸시 멸종 몰두 물질 밀접 발달 발동 발사 발생 발송 발전 별수 별장 불순 불시(?=착) 불신 설득 설정 솔직 실수 실성
    실제 실종 열등 열심 열정 열중 월세 율동 일단 일등 일상 일생 일시 일정 일제 일주(?=일) 절대 절도 절실 절정 절제 질서 질색 질식 질주 철도 철수 철저 출동 출석 출신 출장 출제 점수
    만점 밀당 탈색 팔자 필사 필수 필승 활동 활주 가능성 감수성 공통점 관점 결점 글자 단점 대가(?!족|리) 문법 문자 문제점 사건 성격 시점 싫증 여권 인격 인기(?!척) 장점 정점 조건
    종점 초점 한자(?!리)`),
  `(?<=[칠팔])십`,
  `(?<=[꿈맘음슴둠품물산몸땅굴람름늘울눈간불]|[세일환상]상)속(?!도|상)`,
  `(?<=[꿈맘음슴둠품산몸땅람름늘울눈간불빛숲억묵] |[세일환상]상 )속(?=[에엔의을은]|으로|까지|${TAIL})`,
  `(?<=[람물발말종음름숨장총] ?)소(?=리(?![치친칠쳐쳤]))`,
  `(?<=(?:오늘|겨울|여름|가을|봄|그날) ?)밤(?![하새낮바])`,
  // 将来时词尾 ㄹ 后面的 게、걸、수록…。알게、울지 里的 ㄹ 属于词干，不变；살게、울게 在句尾才是许诺
  `(?<=[${L}])[게께](?=요)`,
  `(?<=[${L}])(?<![알길멀들날달글칠툴늘살울놀열풀돌걸말빌팔물불])[게께]${TAIL}`,
  `(?<=[살울놀열풀돌걸말빌팔물불])게$`,
  `(?<=[${L}])(?:걸${TAIL}|듯|수(?=록|있|없|가|는|밖|도${TAIL})|줄(?=알|몰|은|도|을))`,
  `(?<=[${L}])(?<![별날])(?:것|거(?=야|예|에요|니까|란|라고|라는|면|냐|잖|죠|같|[지다]${TAIL}))`,
  `(?<=[${L}])(?<![알살울놀들길멀열풀돌달말벌밀빌팔틀물날걸불끌떨털덜졸굴글칠툴얼늘])지(?=도|는|라도|언정|를|몰|${TAIL})`,
  `(?<=어떨|[끝각만억떠]날)지`,
  `(?<=[${L}] )(?<!별 )(?:거(?=[야예라란지면같고냐잖죠였]|에요|니까|[니다]?${TAIL})|것|게(?=요|${TAIL})|겁(?=니)|듯|대(?=로)|수(?=[가는록밖있없]|도?${TAIL})|데(?=[가도로]|${TAIL}))`,
  `(?<=[${L}] )(?<!별 )(?:지(?=${TAIL}|도 [모몰])|바(?=[를에]|${TAIL})|적(?=[이에엔도]|${TAIL})|곳(?=[이을에도은으]|${TAIL}))`,
  // “마음을 줄”“말 걸”里的 줄、걸 是动词，不变
  `(?:(?<=[${L}] )(?<![을를날널걸뭘말별] )|(?<=[${withCo('ㅆ')}없찾믿참받잊앉잡죽같싶놓닿많좋싫잃남웃]을 ))(?:건(?=[가데지]|${TAIL})|걸${TAIL}|줄(?=[은도을만알몰]|${TAIL}))`,
  `(?<=(?:할|될|줄|갈|올|볼|릴|만날) )사(?=람)`,
  // 词干收音 ㄴㅁ：안고 → 안꼬、참지 → 참찌；남자、감자、남기다 不变
  `(?<=${HEAD}[안신])(?:고|던|[지게]${TAIL}|도(?=록))`,
  `(?<=[껴어싸켜]안|[참넘숨담품검]|눈감|머금|[다더]듬|${HEAD}[감남심]|살아남)(?:고|던|지(?![어하해했])|게|도(?=록)|거(?=나)|더(?=라)|습(?=니)|다(?![르른름를운]))`,
  `(?<=[참넘숨담품]|[껴어]안)자${TAIL}`,
  `(?<=참)기(?!름)`,
)
/** 合成词里插入 ㄴ，或者 ㄹ 读成 ㄴ：꽃잎 → 꼰닙，온라인 → 온나인。 */
const ADD_N = rules(
  starts(`꽃잎 나뭇잎 풀잎 깻잎 윗입(?=술) 단풍잎 은행잎 솔잎 댓잎 연잎 한여(?=름) 늦여(?=름) 솜이(?=불) 홑이(?=불) 담요 색연(?=필) 학여(?=울) 불여(?=우) 별일 볼일 앞일 웬일 밤일 뒷일
    훗일 집안일 알약 물약 두통약 휘발유 식용유 맨입 한입 물엿 서울역 강남역 부산역 용산역 신촌역 전철역 지하철역 온라 원룸 다운로 판단력 결단력 생산량`),
  `(?<=${HEAD}(?:못 ?|잘못 |옛 ?))[이-잏여-옇야-얗요-욯유-윻]`,
  `(?<=${HEAD}첫 ?)(?![인일])[이-잏여-옇]`,
  `(?<=${HEAD}(?:할 ?|웬 ))일(?=[이은을도만]|${TAIL})`,
  `(?<=[십백천만])육`,
)
/** 收音先停住，再连到后面：맛없어 → 마덥써，不读 마섭써。 */
const CUT = rules(`[맛멋뜻끝빛값넋](?=없)`, `값(?=어치|있)`, `꽃(?=위|안|없)`, `겉(?=옷)`, `${HEAD}웃(?=옷|어른)`, `${HEAD}(?:[첫헛몇못옛](?= ?[아-잏])|잘못(?= [아-잏]))`)
/** 总是一口气读完的搭配，隔着空格也要变音：못 해 → 모 태。 */
const GLUE = rules(`(?<=${HEAD}(?:잘?못|첫|몇|옛)) (?=[가-힣])`, `(?<=[꽃옷낮밥빛]) (?=한${TAIL})`, `(?<=${HEAD}[할웬]) (?=일(?:[이은을도만]|${TAIL}))`)
/** 사이시옷：后面的音变紧，ㅅ 本身不读。 */
const SAI = rules('[햇빗냇콧귓촛젯뒷윗랫샛뱃뭇혓핏잿닷갯릿룻찻횟댓랏밋둣딧횃봇굣곗훗텃맷]|깃(?=발)|숫(?=자)')
const UI_NOUN = /^[거주회동정합논편창결예호열의협건항유]의$/
const MY = /^(?:나|너|저|우리|그대|당신|누군가|그녀|모두|서로)(?=의.)/

/** 前一个音节的收音碰到后一个音节的开头。b 为空 = 后面停住。 */
function meet(a: Syl, b: Syl | null, pair: string, cut: boolean, sai: boolean) {
  const stem = pair[0]
  const c = cut ? END[a.co] : a.co
  a.co = END[c] ?? ''
  if (!b || !c || (b.on === 'ㅇ' && c === 'ㅇ')) return
  const [x, y] = PAIR[c] ?? ['', c]
  const turn = (on: string, tag: string, rest = a.co) => {
    a.co = rest
    b.on = on
    b.tags.push(tag)
  }
  const tense = () => {
    if (!FORT[b.on]) return
    turn(FORT[b.on], 'fort')
    b.soft = true
  }
  if (b.on === 'ㅇ') {
    if (y === 'ㅎ') return x ? turn(x, 'link', '') : void (a.co = '')
    if (!cut && 'ㄷㅌ'.includes(y) && 'ㅣㅕ'.includes(b.vo)) return turn(y === 'ㄷ' ? 'ㅈ' : 'ㅊ', 'palat', x)
    if (x && y === 'ㅅ') b.soft = true // 없어 → 업써
    return turn(b.soft ? 'ㅆ' : y, 'link', x)
  }
  if (b.on === 'ㅎ') {
    if (!PUFF[END[y]]) return
    if (y === 'ㅅ') return turn(PUFF[END[c]] ?? 'ㅌ', 'asp', '')
    return 'ㅈㄷ'.includes(y) && 'ㅣㅕ'.includes(b.vo) ? turn('ㅊ', y === 'ㄷ' ? 'palat' : 'asp', x) : turn(PUFF[END[y]], 'asp', x)
  }
  if (y === 'ㅎ' && 'ㄱㄷㅈ'.includes(b.on)) return turn(PUFF[b.on], 'asp', x)
  if (y === 'ㅎ' && b.on === 'ㅅ') {
    tense()
    a.co = x
    return
  }
  // 不按一般规则简化的双收音：밟다 밥따、넓죽 넙쭉、맑고 말꼬
  if (stem === '밟' || /넓[죽적둥]/.test(pair)) a.co = 'ㅂ'
  if (c === 'ㄺ' && b.on === 'ㄱ' && !'닭흙칡'.includes(stem)) a.co = 'ㄹ'
  if (NOSE[a.co] || 'ㄵㄺ'.includes(c) || ('ㄻㄼㄾ'.includes(c) && !'삶앎덟'.includes(stem))) tense()
  if (NOSE[a.co] && 'ㄴㅁㄹ'.includes(b.on)) {
    a.co = NOSE[a.co]
    if (b.on === 'ㄹ') b.on = 'ㄴ'
    if (!b.extra) a.tags.push('nasal')
  } else if ('ㅁㅇ'.includes(a.co) && b.on === 'ㄹ') turn('ㄴ', 'nasal')
  else if (a.co + b.on === 'ㄴㄹ' || a.co + b.on === 'ㄹㄴ') turn('ㄹ', 'liquid', 'ㄹ')
  else if (sai && b.soft) {
    a.shut = a.co
    a.co = ''
  }
}

/** 一段连着唱的词（空格隔开）的实际发音。结果和输入逐字对齐，空格处为 null。 */
function sound(s: string): (Syl | null)[] {
  const out = [...s].map((c) => (isSyl(c) ? split(c) : null))
  const [tense, extra, cut, glue, sai] = [TENSE, ADD_N, CUT, GLUE, SAI].map((r) => find(s, r))
  let at = 0
  for (const w of s.split(' ')) {
    // 의：词首读 의，作“的”时读 에，其他位置读 이
    const of = w.length > 1 && w.endsWith('의') && !UI_NOUN.test(w) ? w.length - 1 : (MY.exec(w)?.[0].length ?? -1)
    for (let i = 0; i < w.length; i++) {
      const o = out[at + i]!
      if (o.vo !== 'ㅢ') continue
      o.tags.push('ui')
      if (i || o.on !== 'ㅇ') o.vo = i === of ? 'ㅔ' : 'ㅣ'
    }
    at += w.length + 1
  }
  for (const i of extra) Object.assign(out[i]!, { on: 'ㄴ', extra: true })
  for (const i of tense) Object.assign(out[i]!, { on: FORT[out[i]!.on] ?? out[i]!.on, soft: true, tags: ['fort'] })
  out.forEach((a, i) => {
    if (!a) return
    const j = i + (glue.has(i + 1) ? 2 : 1)
    meet(a, out[j] ?? null, s[i] + s[j], cut.has(i), sai.has(i))
    if ('ㅈㅉㅊ'.includes(a.on) && a.vo === 'ㅕ') a.vo = 'ㅓ' // 가져 → 가저
  })
  return out
}

/** 难音：有音变就只说音变；没有才提收音、紧音和元音。 */
function tricky(list: Syl[]): string[] | undefined {
  const all = new Set<string>()
  for (const s of list) {
    if (s.tags.includes('tense')) all.add('tense')
    if ('ㅓㅕ'.includes(s.vo)) all.add('eo')
    for (const t of s.tags) all.add(t)
    if (s.vo === 'ㅡ') all.add('eu')
    if (STOP[s.shut ?? s.co]) all.add(STOP[s.shut ?? s.co])
  }
  const pick = (...keys: string[]) => [...all].filter((t) => keys.includes(t))
  const change = pick('palat', 'asp', 'nasal', 'liquid', 'ui')
  const vowel = all.has('eo') ? 'eo' : 'eu'
  const basic = pick('link', 'stop', 'tense').length ? ['link', 'stop', 'tense'] : ['stopk', 'stopp', 'fort']
  const h = change.length ? [...change, ...pick('link', 'stop', 'tense')] : pick(...basic, vowel)
  // ㄹ 只在收尾或连着两个时才难
  if (!h.length && list.some((s, i) => s.co === 'ㄹ' && (i === list.length - 1 || list[i + 1].on === 'ㄹ'))) h.push('rl')
  return h.length ? h.slice(0, 3) : undefined
}

// ---- 数字 ----

const DIGIT = '영일이삼사오육칠팔구'
/** 汉字数词：1988 → 천구백팔십팔。0 开头或太长的逐个读。 */
function sino(d: string): string {
  if (d === '0') return '영'
  if (d[0] === '0' || d.length > 8) return [...d].map((c) => (c === '0' ? '공' : DIGIT[+c])).join('')
  const four = (n: number) =>
    [...String(n).padStart(4, '0')].map((c, i) => (c === '0' ? '' : (c === '1' && i < 3 ? '' : DIGIT[+c]) + ('천백십'[i] ?? ''))).join('')
  const n = +d
  const top = Math.floor(n / 10000)
  return (top ? (top === 1 ? '' : four(top)) + '만' : '') + four(n % 10000)
}
const ONES = ' 한 두 세 네 다섯 여섯 일곱 여덟 아홉'.split(' ')
const TENS = ' 열 스물 서른 마흔 쉰 예순 일흔 여든 아흔'.split(' ')
/** 数字连同后面的量词。读不准的（1번 可以读 한 번 或 일 번）返回空。 */
function count(d: string, unit: string): string {
  const n = +d.replace(/,/g, '')
  if (/^월/.test(unit) && (n === 6 || n === 10)) return (n === 6 ? '유' : '시') + unit
  if (/^번(?!호|지)/.test(unit) && n < 100) return ''
  const native = /^시(?![대즌절])/.test(unit) ? 12 : /^(?:살|개(?!월|국|년)|명|마리|잔|송이|가지|걸음|마디|사람|달)/.test(unit) ? 99 : 0
  if (n && n <= native) return (n === 20 ? '스무' : TENS[Math.floor(n / 10)] + ONES[n % 10]) + unit
  return sino(d.replace(/,/g, '')) + unit
}

// ---- 词性：只认词表里的词和确定的词尾，拿不准就不标 ----

/** 拆成字母，词干和词尾才好比较：간다 → ㄱㅏㄴㄷㅏ */
const jamo = (s: string) =>
  [...s]
    .map((c) => {
      if (!isSyl(c)) return c
      const { on, vo, co } = split(c)
      return on + vo + co
    })
    .join('')
const table = (o: Record<string, string>) => new Map(Object.entries(o).flatMap(([label, s]) => s.trim().split(/\s+/).map((w) => [w, label] as [string, string])))

/** 整个词照抄。值为空 = 有歧义，不标。 */
const EXACT = table({
  冠词: '이 그 모든 어떤 무슨 이런 그런 저런 어느 옛 첫 여러 오랜 아무런',
  副词: `다시 항상 언제나 늘 정말 정말로 진짜 너무 너무나 아주 매우 참 잘 더 더욱 덜 가장 제일 또 또다시 이미 벌써 아직 아직도 이제 이젠 이제는 이제야 지금 문득 갑자기 자꾸 자꾸만 계속
    결국 혹시 아마 아마도 제발 꼭 절대 절대로 결코 함께 같이 서로 홀로 혼자 그냥 그저 단지 오직 모두 다 전부 많이 조금 조금씩 조금만 점점 빨리 어서 멀리 가까이 깊이 높이 가끔 때로
    때론 바로 곧 먼저 이렇게 그렇게 저렇게 어떻게 왜 안 못 살짝 활짝 훨씬 마치 차라리 오래 영영 아무리 비록 만약 만일 매일 매일매일 좀 막 푹 꽉 훌쩍 살며시 괜히 어느새 어쩌면 어쩜
    왠지 따로 새로 그대로 이대로 스스로 별로 원래 방금 금방 일부러 겨우 그토록 이토록 그만 언젠가 언젠간 거의 똑같이 굳이 더이상 온통 한참 한껏 힘껏 멀리서 가득 어느덧 문득문득
    나란히 이리 저리 밤새 얼마나 때로는 다시는 마음껏`,
  连词: '그리고 그래서 그런데 그러나 하지만 그래도 근데 그러니까 그러면 그럼 또는 혹은',
  感叹词: '아 오 야 어 응 음 예 워 우 와우 안녕 아니',
  代词: '내 네 니 제 누군가',
  '代词 + 助词': '난 넌 널 내가 네가 니가 내게 네게 제가 뭘 누가 누굴 여긴 거긴 우린 우릴 그댄 그댈 이건 그건 저건 이걸 그걸 이게 그게 저게 여기서 거기서 어디서 아무것도 무엇이든 언제까지나',
  '名词 + 助词': '해가 해는 해를',
  '依存名词 + 助词': '거야 거예요 거에요 거니까 거라고 거라는 거죠 거지 거란 거라면 건가 건가요 건지 건데 건데요 걸까 걸까요',
  形容词: '아니야 아냐 아니에요 아니예요',
  数词: '두 세 스무',
  '': '날 걸 건 게 온 한 저 볼 열 풀 돌 살 선 서 자 차 지 새 든 운 잔 보 배 해 일 피 타 사 그래 나라도 나와 나서 나가 가지 보다 보라 대로 사라 해도 가면 사자 사고 지면 가게 보기 주기 내면 피자 오지 자네 지도',
})
/** 后面可以接助词的词。 */
const NOMINAL = table({
  名词: `사랑 마음 맘 눈 눈물 눈빛 눈꽃 눈송이 눈동자 손 손길 손끝 가슴 꿈 꿈속 밤 낮 별 별빛 달 달빛 햇살 햇빛 바람 비 빗물 빗소리 구름 하늘 바다 파도 강 산 꽃 꽃잎 꽃길 나무 숲 봄
    여름 가을 겨울 봄날 계절 노을 새벽 아침 저녁 오늘 내일 어제 하루 시간 순간 세상 세계 세월 추억 기억 생각 이야기 얘기 말 한마디 목소리 노래 멜로디 음악 춤 소리 이름 얼굴 입술
    미소 웃음 머리 어깨 품 향기 온기 숨 숨결 한숨 심장 영혼 몸 길 골목 골목길 거리 집 문 창문 창 창가 방 불빛 빛 어둠 그림자 그늘 끝 시작 처음 마지막 운명 인연 이별 약속 비밀
    거짓말 진심 사람 친구 아이 소년 소녀 연인 엄마 아빠 여자 남자 모습 표정 시선 흔적 상처 아픔 슬픔 기쁨 외로움 그리움 설렘 고백 인사 편지 사진 영화 선물 여행 기차 버스 도시 섬
    우주 지구 태양 무지개 나비 천사 인생 삶 청춘 젊음 자유 희망 용기 힘 마법 날 날개 옆 곁 앞 뒤 위 아래 밖 속 사이 곳 자리 때 때문 전화 커피 술 물 불 얼음 모래 마음속 가슴속
    발걸음 발자국 걸음 이유 의미 대답 질문 정답 답 그때 언덕 거울 나라 오후 주말 햇볕 물결 노랫소리 소원 기적 온도 리듬 무대 조각 마을 고양이 강아지 새 귀 귓가 바닷가 밤하늘
    밤바다 첫눈 발소리 넋 뺨 입맞춤 향 색 하늘빛 노랫말 전부 어른 시계 손가락 가로등 별자리 유리 바보 잠 정도 장면 추위 더위 향수 농담 습관 버릇 관계 감정 느낌 방향 오래전`,
  代词: '나 너 저 그 우리 그대 당신 너희 저희 누구 뭐 무엇 여기 거기 저기 어디 그녀 이것 그것 저것 자기 언제 아무 서로 모두',
  数词: '하나 둘 셋 넷',
  依存名词: '것 거 수 줄 데 듯 뿐 적 채 척 만큼',
})
/** 助词，分为接在收音后、接在元音后、两种都行。 */
const [AFTER_CO, AFTER_VO, AFTER_ANY] = [
  '이 은 을 과 으로 으로는 으로도 아 이야 이여 이라 이라도 이라면 이라는 이라고 이란 이나 이랑 이에요 이죠 이지 이고 이니까 이었어 이었다 이었던 이었지 이었네 이네 이며',
  '가 는 를 와 로 로는 로도 야 여 라도 라면 라는 라고 란 랑 예요 에요 죠 였어 였다 였던 였지 였네',
  `에 의 에서 에게 에게서 에게로 한테 도 만 만을 만이 만은 만의 처럼 까지 까지도 부터 보다 마다 조차 마저 밖에 들이 들은 들을 들의 들도 들과 들에게 들처럼 에는 에도 에만 엔 에선 에서는 에서도 에게는 에게도
    에겐 입니다 인데 인걸 인가 인가요 인지 인 일까 일까요 만큼 뿐 뿐이야 뿐인 뿐이에요 속에 속으로 속에서 속의`,
].map((s) => new Set(s.split(/\s+/)))

/** 动词、形容词的词干。* = 不规则变化（ㅂㄷㅅㅎ 收音）。 */
const PREDICATE = table({
  动词: `가 오 보 주 되 하 자 사 서 타 켜 끄 쓰 쉬 뛰 피 지 추 꾸 깨 내 새 매 헤매 나오 나가 떠나 만나 지나 꿈꾸 바꾸 나누 가지 기다리 들리 흘리 달리 걸리 열리 내리 그리 버리 알리 울리
    올리 두드리 흔들리 빠지 사라지 헤어지 떨어지 느끼 지키 숨기 남기 안기 넘기 즐기 던지 만지 고치 비치 스치 마치 지치 미치 외치 놓치 다치 마시 빛나 태어나 일어나 끝나 깨어나
    생각나 기억나 보내 지내 꺼내 끝내 건네 모르 부르 흐르 오르 떠오르 누르 고르 따르 서두르 이루 멈추 맞추 비추 감추 춤추 배우 지우 채우 키우 피우 세우 태우 싸우 외우 바라 바라보
    좋아하 싫어하 다가오 알 살 울 놀 들 걸 불 날 빌 팔 열 돌 풀 만들 흔들 잠들 물들 머물 저물 시들 떨 이끌 있 잊 찾 믿 웃 받 잡 붙잡 앉 안 참 숨 남 넘 감 담 품 먹 죽 녹 막 닫 얻
    걷* 듣* 싣* 깨닫* 놓 닿 쌓 잃 끊 읽 밟 닮 씻 벗 짓* 돕* 눕* 옮기 붙이 보이 쌓이 놓이 움직이 망설이 반짝이 속삭이 기울이 설레 잊히 닫히 잡히 맺히 기대 달래 매달리 어울리 가르치
    가리 젖 맺 이러 그러 못하 떠들 견디 버티 돌리 날리 밝히 비우 깨우 재우 잠기 담기 번지 퍼지 꺼지 터지 멀어지 이어지 지새우 머금 다가서 돌아서 스며들 다가가 빠져들 떨리 맴돌
    뒤돌 닦 심 식 막히 흩날리 변하 취하 이끌리 지나치 속이 새기 헤아리 쏟아지 피어나 피어오르 흩어지 무너지 부서지 쓰러지 넘어지 사로잡 모으 모이 따 소리치 헤엄치 뒤척이 뒤덮 맡
    꺾 묶 감싸 껴안 끌어안 어루만지 되돌리 돌이키 내밀 삼키`,
  形容词: `좋 싫 많 없 같 작 크 길 멀 깊 높 낮 넓 좁 밝 맑 늦 젊 붉 검 짧 아프 슬프 기쁘 예쁘 이쁘 나쁘 바쁘 고프 어리 여리 느리 흐리 시리 그립* 외롭* 고맙* 아름답* 차갑* 뜨겁* 가볍*
    무겁* 어둡* 무섭* 쉽* 어렵* 두렵* 가깝* 귀엽* 즐겁* 새롭* 자유롭* 눈부시 힘들 푸르 빠르 다르 서툴 그렇* 이렇* 어떻* 하얗* 파랗* 까맣* 빨갛* 노랗* 아니 괜찮 멋있 맛있 재미있
    끝없 변함없 달콤하 따뜻하 따스하 행복하 소중하 조용하 편안하 완벽하 특별하 솔직하 순수하 영원하 선명하 희미하 투명하 이상하 미안하 궁금하 당연하 쓸쓸하 포근하 간절하 시원하
    깨끗하 화려하 찬란하 초라하 어색하 필요하 건강하 똑같 수많 가득하 눈물겹* 아무렇* 낯설 오래되 비밀스럽* 사랑스럽* 여전하 그윽하 싱그럽* 부드럽* 아쉽* 서럽* 안타깝*`,
  助动词: '않 싶',
})
interface Stem {
  label: string
  eu: boolean // 后面能不能接 은、을、으면
  main: string // 原来的词干
}
const BASE = new Map<string, Stem>() // 接 고、지、면
const DROP = new Map<string, Stem>() // ㄹ 词干在 ㄴㅂㅅ 前脱落：살 → 사는
const OPEN = new Map<string, Stem>() // 아/어 形：가、봐、사랑해
function conjugate(w: string, label: string) {
  const j = jamo(w.replace('*', ''))
  const head = j.slice(0, -1)
  const z = j.slice(-1)
  // 词形相同时先到的优先：지다 的 지 不能被 짓다 盖掉
  const base = (x: string, eu = false) => {
    const old = BASE.get(x)
    BASE.set(x, old ? { ...old, eu: old.eu || eu } : { label, main: j, eu })
  }
  const open = (...xs: string[]) => xs.forEach((x) => OPEN.has(x) || OPEN.set(x, { label, main: j, eu: false }))
  base(j, !w.endsWith('*') && !VO.includes(z) && z !== 'ㄹ')
  if (w.endsWith('*')) {
    if (z === 'ㅂ') (base(head + 'ㅇㅜ'), open(head + 'ㅇㅝ', head + 'ㅇㅘ'))
    if (z === 'ㄷ') (base(head + 'ㄹ', true), open(head + 'ㄹㅇㅓ', head + 'ㄹㅇㅏ'))
    if (z === 'ㅅ') (base(head, true), open(head + 'ㅇㅓ'))
    if (z === 'ㅎ') (base(head), open(head.slice(0, -1) + (head.endsWith('ㅑ') ? 'ㅒ' : 'ㅐ')))
  } else if (!VO.includes(z)) {
    open(j + 'ㅇㅏ', j + 'ㅇㅓ')
    if (z === 'ㄹ') DROP.set(head, { label, main: j, eu: false })
  } else if (j.endsWith('ㅎㅏ')) open(head + 'ㅐ')
  else if (z === 'ㅡ') {
    open(head + 'ㅓ', head + 'ㅏ')
    if (head.endsWith('ㄹ')) open(head + 'ㄹㅓ', head + 'ㄹㅏ')
  } else {
    const fused = { ㅣ: 'ㅕ', ㅗ: 'ㅘ', ㅜ: 'ㅝ', ㅚ: 'ㅙ' }[z]
    open(...(fused ? [head + fused] : 'ㅟ' === z ? [] : [j]), j + 'ㅇㅓ', j + 'ㅇㅏ')
  }
}
for (const [w, label] of PREDICATE) conjugate(w, label)
for (const [w, label] of NOMINAL) if (label === '名词') conjugate(w + '하', '动词')

/** 词尾 → 用法。空 = 普通。 */
const ENDING = new Map(
  Object.entries({
    '': `고 지 지만 지는 지도 네 는 ㄴ ㄹ 은 을 다 ㄴ다 는다 는데 ㄴ데 은데 게 기 기에 기만 도록 려 려고 으려 으려고 면서 으면서 며 으며 ㄹ수록 을수록 잖아 는지 ㄴ지 은지 ㄹ지 을지
    ㄹ지도 을지도 ㅁ 음 니 니까 으니 으니까 나 거든 구나 는구나 자마자 고서 길 곤 고는 ㄴ걸 는걸 은걸 ㄹ래 을래 ㄹ래요 을래요 ㄹ텐데 을텐데 ㄴ다고 는다고 다고 다는 ㄴ다는 라고`,
    疑问: '나요 ㄹ까 ㄹ까요 을까 을까요 ㄴ가 ㄴ가요 은가 은가요 는가 는가요 냐 ㅂ니까 습니까',
    假设: '면 으면 다면 ㄴ다면 는다면',
    回想: '던 던데 더라 던가',
    约定: 'ㄹ게 ㄹ게요 을게 을게요 ㄹ께 ㄹ께요 을께 을께요',
    提议: '자',
    敬语: 'ㅂ니다 습니다 네요 죠 지요 세요 으세요 는데요 ㄴ데요 은데요 잖아요 거든요 고요 군요 는군요',
  }).flatMap(([use, s]) => s.trim().split(/\s+/).map((e) => [jamo(e), use] as const)),
)
/** 아/어 形后面能接的。 */
const MORE = new Map([...'서 도 야 라 선 서는 야만 야지'.split(' ').map((e) => [jamo(e), ''] as const), ['', ''], [jamo('요'), '敬语'], [jamo('야죠'), '敬语']])
/** 可以接在 아/어 形后面、合写成一个词的动词：돌아와、안아줘。形容词只能接 지：예뻐져。 */
const SECOND = new Set([...'가오보주지내나앉놓두있서'].concat('버리', '오르', '다니').map(jamo))
const BECOME = new Set([jamo('지')])

type Verb = { label: string; use: string }
function verb(j: string, only?: Set<string>): Verb | null {
  const ending = (rest: string, eu: boolean) => (rest.startsWith('ㅇㅡ') && !eu ? undefined : ENDING.get(rest))
  /** ㅆ、겠 后面的部分。 */
  const closed = (rest: string) => ending(rest, true) ?? (rest.startsWith('ㅇㅓ') ? MORE.get(rest.slice(2)) : undefined)
  for (let i = j.length; i > 0; i--) {
    const head = j.slice(0, i)
    const rest = j.slice(i)
    const ok = (s: Stem | undefined): s is Stem => !!s && (!only || only.has(s.main))
    const [base, drop, open] = [BASE.get(head), DROP.get(head), OPEN.get(head)]
    if (ok(base)) {
      const use = rest.startsWith('ㄱㅔㅆ') ? closed(rest.slice(3)) : ending(rest, base.eu)
      if (use !== undefined) return { label: base.label, use }
    }
    if (ok(open)) {
      const past = rest[0] === 'ㅆ' ? closed(rest.slice(1).replace(/^ㅇㅓㅆ/, '')) : undefined
      if (past !== undefined) return { label: open.label, use: !past || past === '敬语' ? '过去' : past }
      const use = MORE.get(rest)
      if (use !== undefined) return { label: open.label, use }
      const next = only ? null : verb(rest, open.label === '形容词' ? BECOME : SECOND)
      if (next) return { ...next, label: '动词' }
    }
    if (ok(drop) && /^[ㄴㄹㅂㅅ]/.test(rest)) {
      const use = ending(rest, false)
      if (use !== undefined) return { label: drop.label, use }
    }
  }
  return null
}
/** 名词、代词等，单独或加助词。 */
function nominal(w: string): string | undefined {
  for (let i = w.length; i > 0; i--) {
    const label = NOMINAL.get(w.slice(0, i))
    if (!label) continue
    const rest = w.slice(i)
    if (!rest) return label
    if (rest === '들') return label + ' · 复数'
    const co = split(w[i - 1]).co
    if (AFTER_ANY.has(rest) || (co ? AFTER_CO : AFTER_VO).has(rest) || (co === 'ㄹ' && /^로[는도]?$/.test(rest))) return label + ' + 助词'
  }
}
/** 词表里没有、但助词很明确的名词。르 词干的 “부를”“모를” 不是宾语。 */
const MARKED = /.(?:에게서?|에서|한테|처럼|까지|부터|조차|마저|으로|마다)[는도만]?$|.에[는도만]?$|.엔$|^(?!.?(?:[흐부모이오누고기따다바두지찌무우르]|로지)를$)..+를$/
const VERBAL = new RegExp(`[${withCo('ㅆ')}없찾믿참받잊앉잡죽남같싶놓닿많좋싫잃웃걷들닫얻먹읽벗씻넘숨담품녹막늦깊높넓밝맑젊붉검짧작좁낮않끊]을$`)

function pos(w: string, prev: { s: string; p?: string } | undefined, tense: boolean): string | undefined {
  if (/^\d[\d,]*$/.test(w)) return '数词'
  const exact = EXACT.get(w)
  if (exact !== undefined) return exact || undefined
  const n = nominal(w)
  const v = verb(jamo(w))
  if (n?.startsWith('依存')) {
    // 수、줄、데 只有跟在修饰词后面才是依存名词
    if ('것거뿐'.includes(w[0])) return n
    if (w[0] === '줄' && !tense) return v ? v.label : undefined
    return prev && 'ㄴㄹ'.includes(split(prev.s.at(-1)!).co || ' ') ? n : undefined
  }
  if (n && (!v || !n.includes('+') || n.startsWith('代'))) return n
  if (n) return undefined // 숨은、품은：名词和动词都说得通
  const after = prev && (!prev.p || prev.p.startsWith('动词') || prev.p.startsWith('助动词')) ? prev.s : ''
  if (/지[는도를]?$/.test(after) && /^(?:마|말아|말고|마요|마라|말아요|말자|마세요|말라고)$/.test(w)) return /요$/.test(w) ? '助动词 · 敬语' : '助动词'
  if (v) {
    const helps = (/^못[하한할해했]/.test(w) && /지[는도를]?$/.test(after)) || (/^있/.test(w) && (/고$/.test(after) || OPEN.has(jamo(after))))
    return (helps ? '助动词' : v.label) + (v.use && ' · ' + v.use)
  }
  if (/.없이$|.히$/.test(w)) return '副词'
  if (w.length > 1 && w.endsWith('의') && !UI_NOUN.test(w)) return '名词 + 助词'
  if (MARKED.test(w) || (w.length > 2 && /을$/.test(w) && split(w.at(-2)!).co && !VERBAL.test(w))) return '名词 + 助词'
}

// ---- 对外 ----

const KO = '가-힣\u1100-\u11ff\ua960-\ua97c\ud7b0-\ud7fb' // 含拆开写的字母，NFC 后变回整字
const JAMO = '\u3130-\u318f\uffa0-\uffdc' // ㅋㅋ、ㅠㅠ
const SIGN = MARKS.source.slice(1, -1)
const TOKEN = new RegExp(
  [
    '(?<gap>\\s+)',
    `(?<ko>(?:[${KO}]|\\d+(?:,\\d{3})*(?![\\d.]*[\\d\\p{Script=Latin}]))+)`,
    `(?<sign>[${JAMO}]+|[${SIGN}\\p{M}\\p{C}][${SIGN}\\p{M}\\p{Cf}]*)`,
    `[^\\s${SIGN}\\p{C}${KO}${JAMO}]+(?:['’.](?=[\\p{L}\\d])[^\\s${SIGN}\\p{C}${KO}${JAMO}]+)*`,
  ].join('|'),
  'gu',
)

/** 一口气唱的几个词一起算，再按词分开。s = 要读的韩文，数字已经换成汉字数词。 */
function readRun(run: { t: string; s: string }[]): Word[] {
  const text = run.map((w) => w.s).join(' ')
  const all = sound(text)
  let at = 0
  let prev: { s: string; p?: string } | undefined
  return run.map(({ t, s }) => {
    const syls = all.slice(at, at + s.length) as Syl[]
    const h = tricky(syls)
    const p = pos(t.normalize('NFC'), prev, syls[0].tags.includes('fort'))
    at += s.length + 1
    prev = { s, p }
    return { t, r: roman(syls), m: '', ...(p && { p }), k: syls.map(join).join(''), ...(h && { h: s === '같이' ? ['pal'] : h }) }
  })
}

export const readKo: Reader = (text) => {
  const out: Piece[] = []
  let run: { t: string; s: string }[] = []
  let pause = false
  let weak = false // 句点、破折号这类标点后面有空格才算停顿
  let said = false
  const flush = () => {
    out.push(...readRun(run))
    run = []
  }
  for (const { 0: t, groups } of text.trim().matchAll(TOKEN)) {
    const { gap, ko, sign } = groups!
    if (gap) {
      pause ||= weak || gap.length > 1 || gap === '\u3000'
      continue
    }
    let readable = true
    const s = [...(ko ?? '').normalize('NFC').replace(/(\d[\d,]*)(\D*)/g, (_, d, unit) => count(d, unit) || ((readable = false), ''))].filter(isSyl).join('')
    if (pause && said) {
      flush()
      out.push(null)
    }
    pause = weak = false
    if (s && readable) {
      said = true
      run.push({ t, s })
      continue
    }
    flush()
    if (sign || (ko && readable)) {
      out.push(mark(t))
      pause = /[,，、;；…。！？]|\.\./.test(t)
      weak = /[.!?~～:/|–—-]/.test(t)
    } else {
      said = true
      out.push({ t, r: '', m: '' })
    }
  }
  flush()
  return out
}

/** 已知实际发音（例如 보미）时，直接转罗马音，不再套音变规则。 */
export function koFrom(said: string): Pick<Word, 'r' | 'k' | 'h'> {
  const k = said.normalize('NFC').trim()
  const words = k.split(/\s+/).map((w) => {
    const list = [...w].filter(isSyl).map(split)
    list.forEach((s, i) => {
      const before = list[i - 1]?.co ?? ''
      s.co = END[s.co] ?? ''
      if (s.vo === 'ㅢ') s.tags.push('ui')
      // 收音 ㄱㄷㅂ 和将来时 ㄹ 后面的紧音是自动变的，罗马音不写
      if (PLAIN[s.on] && (NOSE[before] || (before === 'ㄹ' && s.on + s.vo === 'ㄲㅔ'))) Object.assign(s, { soft: true, tags: s.tags.map((t) => (t === 'tense' ? 'fort' : t)) })
    })
    return list
  })
  const h = tricky(words.flat())
  return { r: words.map(roman).join(' ').trim(), k, ...(h && { h }) }
}
