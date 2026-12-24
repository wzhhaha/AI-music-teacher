export type ThemeId = 'apple' | 'qq' | 'lol' | 'genshin'
export type Tone = 'light' | 'dark'
export type Fx = 'none' | 'snow' | 'ember' | 'holo'

export interface Bg {
  id: string
  theme: 'lol' | 'genshin'
  name: string
  file: string
  shape: 'land' | 'port'
  tone: Tone
  /** 横图在电脑上的取景位置 */
  pos: string
  /** 以左边为原点放大，把人物推向右侧，给歌词让位 */
  zoom?: number
  /** 手机竖屏上的取景位置 */
  mpos: string
  fx: Fx
  /** 文字背后的底色（r g b） */
  tint: string
  accent: string
  accent2: string
}

export const THEMES: { id: ThemeId; name: string; desc: string }[] = [
  { id: 'apple', name: '苹果', desc: '毛玻璃与大号歌词，背景随封面变色' },
  { id: 'qq', name: 'QQ', desc: '蓝白清爽，歌词变成聊天气泡' },
  { id: 'lol', name: '英雄联盟', desc: '金边切角，两种皮肤氛围' },
  { id: 'genshin', name: '原神', desc: '冰蓝银白，星饰细线与落雪' },
]

export const BGS: Bg[] = [
  { id: 'ahri', theme: 'lol', name: '魔女 · 阿狸', file: '1kx38w', shape: 'land', tone: 'dark', pos: '12% 40%', mpos: '66% 50%', fx: 'ember', tint: '9 6 16', accent: '#e08bff', accent2: '#c8aa6e' },
  { id: 'dove', theme: 'lol', name: '幻灵白鸽 · 萨勒芬妮', file: 'seraphine', shape: 'land', tone: 'light', pos: '50% 30%', zoom: 1.2, mpos: '68% 50%', fx: 'holo', tint: '246 240 255', accent: '#a02fc0', accent2: '#2b86c9' },
  { id: 'snowfield', theme: 'genshin', name: '雪原花束', file: '7jemgy', shape: 'land', tone: 'light', pos: '14% 40%', mpos: '49% 50%', fx: 'snow', tint: '226 236 248', accent: '#2f5fae', accent2: '#a5834a' },
  { id: 'chess', theme: 'genshin', name: '棋局', file: '6l78wq', shape: 'land', tone: 'dark', pos: '0% 50%', mpos: '50% 50%', fx: 'snow', tint: '18 26 42', accent: '#a9d3ff', accent2: '#e2cd9c' },
  { id: 'journey', theme: 'genshin', name: '星辉旅途', file: 'yqwo97', shape: 'land', tone: 'dark', pos: '100% 40%', mpos: '76% 50%', fx: 'snow', tint: '16 34 74', accent: '#a9d8ff', accent2: '#ecd6a2' },
  { id: 'garden', theme: 'genshin', name: '冰晶庭院', file: 'gwv9ee', shape: 'land', tone: 'dark', pos: '50% 26%', zoom: 1.34, mpos: '46% 50%', fx: 'snow', tint: '14 44 66', accent: '#a5ecff', accent2: '#f0d79c' },
  { id: 'gaze', theme: 'genshin', name: '夜色凝望', file: 'jeldjy', shape: 'port', tone: 'dark', pos: '50% 30%', mpos: '40% 30%', fx: 'snow', tint: '19 26 46', accent: '#b4d4ff', accent2: '#e5d0a0' },
  { id: 'bouquet', theme: 'genshin', name: '冰花之约', file: 'gw1dkd', shape: 'port', tone: 'dark', pos: '50% 30%', mpos: '55% 40%', fx: 'snow', tint: '17 29 48', accent: '#b0d8ff', accent2: '#f0dc9a' },
  { id: 'ensemble', theme: 'genshin', name: '雪夜群像', file: 'lydjwq', shape: 'port', tone: 'dark', pos: '50% 30%', mpos: '50% 40%', fx: 'snow', tint: '18 24 62', accent: '#b6ccff', accent2: '#ffc0a8' },
  { id: 'comet', theme: 'genshin', name: '流星', file: 'ogwk1p', shape: 'port', tone: 'dark', pos: '50% 20%', mpos: '50% 30%', fx: 'snow', tint: '14 18 38', accent: '#aee3ff', accent2: '#e4d3a6' },
  { id: 'frost', theme: 'genshin', name: '指尖霜花', file: '7jog9v', shape: 'port', tone: 'light', pos: '50% 20%', mpos: '40% 20%', fx: 'snow', tint: '226 232 252', accent: '#3d56b8', accent2: '#9a7c49' },
]
export const bgById = (id: string) => BGS.find((b) => b.id === id)
export const bgsOf = (theme: ThemeId) => BGS.filter((b) => b.theme === theme)
