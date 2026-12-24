// kuromoji 的内部文件没有类型说明。
declare module 'kuromoji/src/dict/DynamicDictionaries.js' {
  export default class DynamicDictionaries {
    loadTrie(base: Int32Array, check: Int32Array): void
    loadTokenInfoDictionaries(info: Uint8Array, pos: Uint8Array, map: Uint8Array): void
    loadConnectionCosts(costs: Int16Array): void
    loadUnknownDictionaries(unk: Uint8Array, pos: Uint8Array, map: Uint8Array, cat: Uint8Array, compat: Uint32Array, invoke: Uint8Array): void
  }
}
declare module 'kuromoji/src/Tokenizer.js' {
  export default class Tokenizer {
    constructor(dic: unknown)
  }
}
