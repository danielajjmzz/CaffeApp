"""
tests/check_tokens.py: static checks for the cleanup rules.
  - styles.css: no hex / rgb / px / font names outside :root
  - app.js + index.html: no hex colors, no px values, no inline font sizes,
    no console logs
  - every class used in app.js/index.html exists in styles.css, and every
    class in styles.css is used somewhere (no dead styles)
Run: python3 tests/check_tokens.py
"""
import re, sys, pathlib

root = pathlib.Path(__file__).resolve().parent.parent
css = (root / 'styles.css').read_text()
js = (root / 'app.js').read_text()
html = (root / 'index.html').read_text()
problems = []

# --- styles.css: everything after :root must use variables
root_end = css.index('}', css.index(':root')) + 1
body = re.sub(r'/\*.*?\*/', '', css[root_end:], flags=re.S)
body_no_media = re.sub(r'@media\s*\([^)]*\)', '', body)   # media queries can't use var()
for pat, what in [(r'#[0-9a-fA-F]{3,8}\b', 'hex color'), (r'rgba?\(', 'rgb color'),
                  (r'(?<![\w-])\d*\.?\d+px', 'px value'), (r"'(Fraunces|DM Sans|Geist|Geist Mono)'", 'font name')]:
    for m in re.finditer(pat, body_no_media):
        line = body_no_media[:m.start()].count('\n')
        problems.append(f'styles.css: {what} outside :root -> {m.group(0)!r}')

# --- app.js / index.html
for name, src in [('app.js', js), ('index.html', html)]:
    code = re.sub(r'<!--.*?-->', '', src, flags=re.S)
    for pat, what in [(r'#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![\w-])', 'hex color'),
                      (r'\d+px', 'px value'), (r'font-size\s*:', 'inline font size'),
                      (r'console\.(log|warn|error|debug)', 'console call'),
                      (r'style="(?![^"]*--)', 'inline style without a variable')]:
        for m in re.finditer(pat, code):
            # ignore hex in data attributes / ids like #lists-study routes
            if what == 'hex color' and re.match(r'#(lists|cafe|explore|me|demo|view)', code[m.start():m.start() + 8]):
                continue
            problems.append(f'{name}: {what} -> {m.group(0)!r}')

# --- class usage
css_classes = set(re.findall(r'\.([a-zA-Z][\w-]*)', re.sub(r'/\*.*?\*/', '', css, flags=re.S)))
used_text = js + html
used = set()
for attr in re.findall(r'class="([^"]*)"', used_text):
    for tok in re.split(r'\s+', re.sub(r'\$\{[^}]*\}', ' ', attr)):
        if tok: used.add(tok)
# classes added through template expressions / data values
dynamic = {'study', 'social', 'grab', 'saved', 'ink', 'on', 'flash', 'unranked', 'mine', 'thumb-compare',
           'ring-lg', 'has-photo', 'today', 'is-busy', 'broken', 'avatar-lg', 'avatar-sm', 'part-alt', 'is-selected', 'drink', 'atmosphere', 'private', 'public', 'icon-md', 'icon-sm', 'icon-muted', 'icon-lg', 'icon'}
used |= dynamic
# Leaflet builds its own .leaflet-* elements at runtime; we only restyle them
used |= {c for c in css_classes if c.startswith('leaflet-')}
for c in sorted(css_classes - used):
    if not re.search(r'["\'\s]' + re.escape(c) + r'["\'\s]', used_text):
        problems.append(f'styles.css: unused class .{c}')
for c in sorted(used - css_classes):
    problems.append(f'markup: class "{c}" has no style')

for p in problems:
    print('FAIL', p)
print(f'{len(problems)} problems')
sys.exit(1 if problems else 0)
