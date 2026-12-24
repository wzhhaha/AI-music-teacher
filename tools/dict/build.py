"""把三份公开词典精简成软件用的离线词典：public/dict/{ja,ko,en,yue}.txt.gz

用法：python -I tools/dict/build.py <原始数据文件夹>
原始数据（不放进仓库）：
  ja/x/package/dict-*.json   npm 包 @langle/ja-zh 2026.1223.1（CC BY-SA 4.0）
  ko/krdict.zip              韩国国立国语院 韩国语基础词典 XML（CC BY-SA 2.0 KR）
  en/ecdict.csv              ECDICT（MIT）
粤语和补充词条是自己写的：同目录的 yue.txt、en.txt、ja.txt。

每行一个词条，用 Tab 分开：词、词性、意思、变化形（! 开头 = 自己写的）。同一个词可以有几行，常用的在前。
"""
import csv, ctypes, gzip, json, re, sys, zipfile
import xml.etree.ElementTree as ET
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent.parent / 'public' / 'dict'
csv.field_size_limit(10**9)


def tidy(s):
    s = re.sub(r'\s+', ' ', s or '').strip()
    s = re.sub(r'\s*[,;]\s*', '，', s)
    return s.strip('，、；。 ')


def join(glosses, most=3, longest=44):
    """去掉重复的说法，最多留几条。"""
    seen, out = set(), []
    for g in glosses:
        parts = [x for x in re.split(r'，(?![^（]*）)', tidy(g)) if x and x not in seen]
        if not parts:
            continue
        seen.update(parts)
        g = '，'.join(parts[:4])
        if out and len('；'.join(out)) + len(g) > longest:
            continue
        out.append(g)
        if len(out) == most:
            break
    return '；'.join(out)


def extra(name):
    rows = []
    for line in (HERE / name).read_text(encoding='utf-8').splitlines():
        if line and not line.startswith('#'):
            w, p, m = (line.split('\t') + ['', ''])[:3]
            rows += [[x, p, m, '!'] for x in w.split('/')]  # ! = 自己写的，查到就不用再看别的
    return rows


def save(name, rows):
    text = '\n'.join('\t'.join(r).rstrip('\t') for r in rows)
    data = gzip.compress(text.encode(), 9, mtime=0)
    (OUT / f'{name}.txt.gz').write_bytes(data)
    print(f'{name}: {len(rows)} 条，压缩后 {len(data) / 1024:.0f} KB')


# ---------- 日语 ----------
JA_POS = {'noun': '名词', 'verb': '动词', 'adjective': '形容词', 'adverb': '副词', 'particle': '助词', 'pronoun': '代词', 'auxiliary': '助动词',
          'interjection': '感叹词', 'conjunction': '连词', 'prefix': '接头词', 'suffix': '接尾词', 'numeral': '数词', 'number': '数词', 'counter': '量词',
          'adnominal': '连体词', 'determiner': '连体词', 'phrase': '短语', 'expression': '短语', 'proper noun': '专名', 'name': '专名'}


def japanese(src):
    mine = extra('ja.txt')
    done = {r[0] for r in mine}
    rows = mine
    for f in sorted((src / 'ja/x/package').glob('dict-*.json')):
        for w, (senses, _) in json.loads(f.read_text(encoding='utf-8')).items():
            if w in done or not re.search(r'[\u3041-\u30ff\u4e00-\u9fff々]', w) or len(w) > 12:
                continue
            groups = {}
            for pos, gloss, *_ in senses:
                gloss = re.sub(r'\[[^\]]*\]', '', gloss)
                if re.search(r'[\u4e00-\u9fff]', gloss):
                    groups.setdefault(pos, []).append(gloss)
            for pos, g in list(groups.items())[:3]:
                m = join(g)
                if m:
                    rows.append([w, JA_POS.get(pos, ''), m, ''])
    save('ja', rows)


# ---------- 韩语 ----------
KO_POS = {'명사': '名词', '동사': '动词', '형용사': '形容词', '부사': '副词', '관형사': '冠词', '대명사': '代词', '수사': '数词', '감탄사': '感叹词',
          '의존 명사': '依存名词', '보조 동사': '助动词', '보조 형용사': '助动词', '접사': '词缀', '조사': '助词', '어미': '词尾', '품사 없음': '语法'}
LEVEL = {'초급': 0, '중급': 1, '고급': 2}
NONE = '(无对应词汇)'


def feats(e):
    return {f.get('att'): f.get('val') for f in e.findall('feat')}


def ko_file(job):
    path, name = job
    out = []
    with zipfile.ZipFile(path).open(name) as f:
        for _, e in ET.iterparse(f):
            if e.tag != 'LexicalEntry':
                continue
            a = feats(e)
            word = feats(e.find('Lemma')).get('writtenForm', '')
            forms = [feats(r).get('writtenForm') for w in e.findall('WordForm') if feats(w).get('type') == '활용' for r in [w, *w.findall('FormRepresentation')]]
            zh = [(q.get('lemma') or '', q.get('definition') or '') for s in e.findall('Sense') for q in map(feats, s.findall('Equivalent')) if q.get('language') == '중국어']
            out.append((word, a.get('partOfSpeech', ''), a.get('lexicalUnit', ''), LEVEL.get(a.get('vocabularyLevel'), 3), int(a.get('homonym_number') or 0), [x for x in forms if x], zh))
            e.clear()
    return out


def korean(src):
    path = src / 'ko/krdict.zip'
    with ProcessPoolExecutor(4) as pool:
        raw = [r for part in pool.map(ko_file, [(path, i.filename) for i in zipfile.ZipFile(path).infolist()]) for r in part]
    rows = extra('ko.txt')
    done = {r[0] for r in rows}
    for word, pos, unit, level, no, forms, zh in sorted(raw, key=lambda r: (r[3], r[4])):
        grammar = pos in ('조사', '어미') or unit.startswith('문법')
        kind = '助词' if pos == '조사' else '语法' if grammar else KO_POS.get(pos, '')
        mine = next((r for r in rows if r[0] == word), None) if word in done else None
        if not zh or (unit != '단어' and not grammar) or (mine and not (word.endswith('다') and forms)):
            continue
        p = kind
        if grammar:
            # 词尾和助词没有对应的中文词，改用说明
            m = re.sub(r'^\([^)]*\)', '', zh[0][1]).strip()
            m = re.sub(r'^(?:[^。]{0,8}(?:语尾|助词)。)', '', m).strip('。')
        else:
            m = join([a for a, _ in zh if a and a != NONE]) or tidy(zh[0][1])
        extra_forms = ''
        if word.endswith('다') and pos in ('동사', '형용사', '보조 동사', '보조 형용사'):
            open_ = [f for f in forms if re.search(r'[ㅏㅓㅐㅔㅕㅘㅝㅙㅞ]$', ''.join(vowel_end(f)))]
            eu = [f[:-1] for f in forms if f.endswith('니')]
            extra_forms = ','.join(dict.fromkeys(open_)) + ';' + ','.join(dict.fromkeys(eu))
        if mine:
            # 自己写的意思，配上词典里的变化形
            if mine[3] == '!':
                mine[3] = '!' + extra_forms
            continue
        rows.append([word, p, m, extra_forms])
    save('ko', rows)


def vowel_end(form):
    """最后一个字没有收音时，返回它的元音。"""
    n = ord(form[-1]) - 0xAC00
    return 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'[n // 28 % 21] if 0 <= n < 11172 and n % 28 == 0 else ''


# ---------- 英语 ----------
EN_POS = {'n': '名词', 'v': '动词', 'vt': '动词', 'vi': '动词', 'a': '形容词', 'adj': '形容词', 'ad': '副词', 'adv': '副词', 'prep': '介词', 'conj': '连词', 'pron': '代词',
          'interj': '感叹词', 'int': '感叹词', 'art': '冠词', 'aux': '助动词', 'num': '数词', 'abbr': '缩写'}


def regular(w):
    """规则变化形。软件里按同样的规则还原，所以不用存。"""
    y = w[:-1] if re.search(r'[^aeiou]y$', w) else None
    e = w[:-1] if w.endswith('e') else w
    twice = w + w[-1]
    out = {w + 's', w + 'es', e + 'ed', e + 'ing', e + 'er', e + 'est', twice + 'ed', twice + 'ing', twice + 'er', twice + 'est'}
    return out | ({y + x for x in ('ies', 'ied', 'ier', 'iest')} if y else set())


def english(src):
    mine = extra('en.txt')
    done = {r[0] for r in mine}
    words, forms, rank = {}, {}, {}
    with open(src / 'en/ecdict.csv', encoding='utf-8', newline='') as f:
        for r in csv.DictReader(f):
            w = r['word']
            bnc, frq = int(r['bnc'] or 0), int(r['frq'] or 0)
            if not re.fullmatch(r"[a-z]+(?:['-][a-z]+)*", w) or not (r['tag'] or r['collins'] not in ('', '0') or r['oxford'] == '1' or 0 < bnc <= 30000 or 0 < frq <= 30000):
                continue
            ex = dict(x.split(':', 1) for x in r['exchange'].split('/') if ':' in x)
            lines = [x for x in re.split(r'\\n|\\r|\n', r['translation']) if x and not x.startswith('[') and not re.search(r'的(?:过去|现在|复数|第三人称|名词复数|比较级|最高级)', x)]
            groups = {}
            for x in lines:
                m = re.match(r'([a-z]+)\.\s*(.*)', x)
                pos, g = (EN_POS.get(m[1], ''), m[2]) if m else ('', x)
                g = re.sub(r'\[[^\]]*\]', '', g)
                if re.search(r'[\u4e00-\u9fff]', g):
                    groups.setdefault(pos, []).append(g)
            rank[w] = min(x for x in (bnc, frq, 99999) if x)
            words[w] = [[w, p, join([re.sub(r'\s*,\s*', '，', x) for x in g], 2, 26), ''] for p, g in list(groups.items())[:3]]
            for kind in 'pdi3srt':
                for x in ex.get(kind, '').split(','):
                    if re.fullmatch(r"[a-z'-]+", x) and x != w and x not in regular(w):
                        forms.setdefault(w, []).append(x)
    rows = mine
    for w in sorted(words, key=lambda w: rank[w]):
        got = words[w] if w not in done else [['', '', '', '']]
        for i, row in enumerate(got):
            row[3] = ' '.join(dict.fromkeys(forms.get(w, []))) if i == 0 else ''
            if row[0] and row[2]:
                rows.append(row)
        if w in done and forms.get(w):
            next(r for r in rows if r[0] == w)[3] = '! ' + ' '.join(dict.fromkeys(forms[w]))
    save('en', rows)


def simplified():
    """繁体 → 简体的单字对照，用 Windows 自带的转换。粤语歌词里和普通话相同的词靠它显示。"""
    out = []
    buf = ctypes.create_unicode_buffer(4)
    for n in range(0x4E00, 0xA000):
        c = chr(n)
        if ctypes.windll.kernel32.LCMapStringEx('zh-CN', 0x02000000, c, 1, buf, 4, None, None, 0) and buf[0] != c:
            out.append(c + buf[0])
    return ''.join(out)


if __name__ == '__main__':
    src = Path(sys.argv[1])
    japanese(src)
    korean(src)
    english(src)
    save('yue', [['#', '', simplified(), ''], *extra('yue.txt')])
