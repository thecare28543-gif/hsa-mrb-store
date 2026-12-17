"""Build the Thai version of HSA MRB Store from the English files.

Run after EVERY change to the English files:   python tools/build_th.py
English (source)        -> Thai (generated, do not edit by hand)
HSA_MRB_STORE.html      -> HSA_MRB_STORE.th.html
app.js / sync.js        -> app.th.js / sync.th.js
login.html users.html manual.html -> *.th.html
Dictionary: i18n/en_th.json  ("pairs" + "extra"; "data_values" only inside HTML text so stored data stays the same on every PC).
A text piece is everything between ' " ` < > { } or a line break; only whole pieces that match a dictionary key are replaced.
"""
import io, json, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D = json.load(io.open(os.path.join(ROOT, 'i18n', 'en_th.json'), encoding='utf8'))
MAP = dict(D['pairs']); MAP.update(D.get('extra', {}))
DATA = {k: v for k, v in D['pairs'].items() if k in set(D['data_values'])}
DATA.update(D.get('text_only', {}))
for k in D['data_values']: MAP.pop(k, None)
FILES = {'HSA_MRB_STORE.html': 'HSA_MRB_STORE.th.html', 'app.js': 'app.th.js', 'sync.js': 'sync.th.js',
         'login.html': 'login.th.html', 'users.html': 'users.th.html', 'manual.html': 'manual.th.html'}
LINKS = [('HSA_MRB_STORE.html', 'HSA_MRB_STORE.th.html'), ('login.html', 'login.th.html'), ('users.html', 'users.th.html'),
         ('manual.html', 'manual.th.html'), ('src="app.js"', 'src="app.th.js"'), ('src="sync.js"', 'src="sync.th.js"'), ("s.src = 'app.js'", "s.src = 'app.th.js'")]
TOK = re.compile(r"[^'\"`<>{}\n]+")
def build(src):
    def sub(m):
        s = m.group(0); k = s.strip()
        if not k: return s
        v = MAP.get(k)
        if v is None and k in DATA and m.start() > 0 and src[m.start() - 1] == '>' and src[m.end():m.end() + 1] == '<': v = DATA[k]
        if v is None: return s
        a = len(s) - len(s.lstrip()); b = len(s.rstrip())
        return s[:a] + v + s[b:]
    out = TOK.sub(sub, src)
    for a, b in LINKS: out = out.replace(a, b)
    out = out.replace('<html lang="en">', '<html lang="th">')
    return out
n = 0
for a, b in FILES.items():
    src = io.open(os.path.join(ROOT, a), encoding='utf8').read()
    io.open(os.path.join(ROOT, b), 'w', encoding='utf8', newline='').write(build(src)); n += 1
print(f'built {n} Thai files')
