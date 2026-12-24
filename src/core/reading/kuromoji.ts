// 加载日语分词词典。kuromoji 自带的加载器依赖 Node 的 path，在界面里用不了，这里直接读文件。
import DynamicDictionaries from 'kuromoji/src/dict/DynamicDictionaries.js'
import Tokenizer from 'kuromoji/src/Tokenizer.js'
import type { IpadicFeatures, Tokenizer as T } from 'kuromoji'

/** read：给文件名，返回解压后的内容。 */
export async function loadTokenizer(read: (name: string) => Promise<ArrayBuffer>): Promise<T<IpadicFeatures>> {
  const names = ['base', 'check', 'tid', 'tid_pos', 'tid_map', 'cc', 'unk', 'unk_pos', 'unk_map', 'unk_char', 'unk_compat', 'unk_invoke']
  const f = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await read(n + '.dat.gz')] as const)))
  const u8 = (n: string) => new Uint8Array(f[n])
  const dic = new DynamicDictionaries()
  dic.loadTrie(new Int32Array(f.base), new Int32Array(f.check))
  dic.loadTokenInfoDictionaries(u8('tid'), u8('tid_pos'), u8('tid_map'))
  dic.loadConnectionCosts(new Int16Array(f.cc))
  dic.loadUnknownDictionaries(u8('unk'), u8('unk_pos'), u8('unk_map'), u8('unk_char'), new Uint32Array(f.unk_compat), u8('unk_invoke'))
  return new Tokenizer(dic) as T<IpadicFeatures>
}
