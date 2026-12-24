// 四种语言的注音模块都遵守这个约定。
import type { Word } from '../words'

/** null = 句中停顿（空格）；mark = 标点。拼回去必须和原文一致（空格除外）。 */
export type Piece = Word | null
/** 传进来的只有本语言的文字、空格和标点；别的语言由 index.ts 分给对应的模块。 */
export type Reader = (text: string) => Piece[]

/** 切出标点。两边共用，保证各语言的标点处理一致。 */
export const MARKS = /[\p{P}\p{S}]/u
export const mark = (t: string): Word => ({ t, r: '', m: '', mark: true })
