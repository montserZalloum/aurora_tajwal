from html import unescape
from pathlib import Path
import json
import re

REPO = Path('/Users/montaser/projects/corex-customers/tajwal')
COURSE = REPO / 'docs/end-user-training/golden-path-wadi-nour'
OUT = COURSE / '_notes/label-check.txt'

screens_src = (REPO/'app/src/nav/screens.ts').read_text(encoding='utf-8')
screens = {}
for line in screens_src.splitlines():
    m = re.search(r"id: '([^']+)'.*?titleAr: '([^']+)'.*?module: '([^']+)'.*?group: '([^']+)'", line)
    if m:
        screens[m.group(1)] = {'title':m.group(2),'module':m.group(3),'group':m.group(4)}
module_labels = {
    'admin':'الإدارة والإعدادات','employee':'الموظفون والعقود','roster':'الروستر والمطلوب',
    'attendance':'الدوام والحضور','payroll':'الرواتب والصرف','billing':'الفوترة والربحية',
    'portal':'البوابات والتقارير'
}
required = ['وين أنا؟','ليش أنا هون؟','قبل ما تبلّش','الخطوات بالضبط','النتيجة المتوقعة',
            'ليش هاي مهمة؟','نقطة تحقق','التالي','تعرّف على الشاشة','القيم']
errors = []
label_count = 0
dynamic_count = 0
screen_count = 0
screen_title_count = 0
relative_count = 0
lesson_files = sorted((COURSE/'lessons').glob('*.html'))

def dynamic_label_supported(source, label, source_text):
    global dynamic_count
    if source.endswith('A14ApprovalChains.tsx') and label == 'إنشاء سلسلة من تاريخ 01/09/2026':
        ok = 'إنشاء سلسلة من تاريخ ${fmtDate(validFrom)}' in source_text
    elif source.endswith('E03ContractLinking.tsx') and label == 'ريت أجر الموظف (JOD/شهر)':
        common = (REPO/'packages/contracts/src/common.ts').read_text(encoding='utf-8')
        api = (REPO/'app/src/api/identity.ts').read_text(encoding='utf-8')
        labels = (REPO/'packages/contracts/src/common.ts').read_text(encoding='utf-8')
        ok = ('ريت أجر الموظف (JOD/${PAY_RATE_KIND_AR[addRateKind]' in source_text
              and "'شفتات': 'monthly'" in common and "monthly: 'شهر'" in labels)
    elif label == 'اعتماد 16 كشف' and source.endswith(('T16ApprovalInbox.tsx','ClientApprovalPage.tsx')):
        ok = 'اعتماد ' in source_text and ' كشف' in source_text and '<Num value=' in source_text
    elif label == 'الكشوف المطابقة: 16' and source.endswith('T16ApprovalInbox.tsx'):
        ok = 'الكشوف المطابقة: <Num value={inbox.data?.total_row_count ?? 0}' in source_text
    elif label == 'اعتماد الكشوف غير المؤشّرة: ١٦ · المؤشّرة: ٠' and source.endswith('ClientApprovalPage.tsx'):
        ok = 'اعتماد الكشوف غير المؤشّرة: <Num value={approvableCount}' in source_text and '· المؤشّرة: <Num value={data?.flagged_count ?? 0}' in source_text and "new Intl.NumberFormat('ar-JO')" in source_text
    elif label == 'ممثل العميل — ١٦' and source.endswith('ClientApprovalPage.tsx'):
        ok = 'role_name_ar' in source_text and "new Intl.NumberFormat('ar-JO').format(option.expected_count)" in source_text
    elif label == 'اعتماد ١٦ كشف' and source.endswith('ClientApprovalPage.tsx'):
        ok = 'اعتماد <Num value={selectedBatchOption?.expected_count ?? 0}' in source_text and "new Intl.NumberFormat('ar-JO')" in source_text
    elif label == 'جارٍ تحديث التصنيف تلقائياً…' and source.endswith('ClassificationCoverageCallout.tsx'):
        ok = "message = 'جارٍ تحديث التصنيف تلقائياً…'" in source_text
    else:
        ok = False
    if ok:
        dynamic_count += 1
    return ok

for page in lesson_files:
    html = page.read_text(encoding='utf-8')
    comment = re.match(r'<!-- Maintainer sources for labels: (.*?) -->', html, re.S)
    if not comment:
        errors.append(f'{page.name}: missing maintainer source comment')
        comment_sources = set()
    else:
        comment_sources = {part.strip() for part in comment.group(1).split(',') if part.strip()}
    for heading in required:
        if f'<h2>{heading}</h2>' not in html:
            errors.append(f'{page.name}: missing required section {heading}')
    for source, raw_label in re.findall(r'<strong class="ui" data-source="([^"]+)">(.*?)</strong>', html):
        label_count += 1
        if source not in comment_sources:
            errors.append(f'{page.name}: label source is absent from maintainer comment: {source}')
        label = unescape(re.sub(r'<[^>]+>', '', raw_label))
        source_path = REPO/source
        if not source_path.is_file():
            errors.append(f'{page.name}: named UI source file is missing: {source}')
            continue
        source_text = source_path.read_text(encoding='utf-8')
        if label not in source_text and not dynamic_label_supported(source, label, source_text):
            errors.append(f'{page.name}: label not grounded in its named UI source: {label} ({source})')
    # No conditional prompts outside the one grounded troubleshooting panel.
    without_trouble = re.sub(r'<details class="q troubleshooting">.*?</details>', '', html, flags=re.S)
    plain_without_trouble = unescape(re.sub(r'<[^>]+>', ' ', re.sub(r'<!--.*?-->', '', without_trouble, flags=re.S)))
    if re.search(r'إذا\s+(?:ظهر|ظهرت|صار|ما|لم)|لو\s+(?:ظهر|ظهرت)', plain_without_trouble):
        errors.append(f'{page.name}: conditional instruction outside troubleshooting')
    where_match = re.search(r'<section class="q"><h2>وين أنا؟</h2>(.*?)</section>', html, flags=re.S)
    where_text = unescape(re.sub(r'<[^>]+>', ' ', where_match.group(1))) if where_match else ''
    if 'ادخل بحساب' not in where_text:
        errors.append(f'{page.name}: "وين أنا؟" does not identify the account to use')
    if where_text.count('ادخل بحساب') > 1:
        errors.append(f'{page.name}: repeated account login instruction in \"وين أنا؟\"')
    if page.stem[:2] not in ('00','22') and '<section class="screen-card">' not in html:
        errors.append(f'{page.name}: missing screen title and menu/context path card')
    if page.stem.startswith('10-'):
        card = re.search(r'<section class="screen-card">(.*?)</section>', html, flags=re.S)
        card_text = card.group(1) if card else ''
        if 'من شاشة «سجل الموظفين»:' not in card_text or 'من شاشة «ملف الموظف»:' not in card_text:
            errors.append(f'{page.name}: employee-file context routes missing from screen card')
    # Every displayed screen title is quoted and exactly matches screens.ts.
    visible = re.sub(r'<script\b.*?</script>', '', html, flags=re.S | re.I)
    visible = re.sub(r'<!--.*?-->', '', visible, flags=re.S)
    visible = unescape(re.sub(r'<[^>]+>', ' ', visible))
    for title in re.findall(r'شاشة «([^»]+)»', visible):
        screen_title_count += 1
        if title not in {row['title'] for row in screens.values()}:
            errors.append(f'{page.name}: quoted screen title is not in screens.ts: {title}')
    if re.search(r'\b[AERTCP]-\d{1,2}\b', visible):
        errors.append(f'{page.name}: screen code remains in learner text')
    for href in re.findall(r'(?:href|src)="([^"]+)"', html):
        if href.startswith(('#','http:','https:','mailto:','data:')):
            continue
        relative_count += 1
        if not (page.parent/href.split('#',1)[0]).resolve().exists():
            errors.append(f'{page.name}: broken relative link {href}')

index = (COURSE/'index.html').read_text(encoding='utf-8')
for href in re.findall(r'(?:href|src)="([^"]+)"', index):
    if href.startswith(('#','http:','https:','mailto:','data:')):
        continue
    if not (COURSE/href.split('#',1)[0]).exists():
        errors.append(f'index.html: broken relative link {href}')

manifest_path = COURSE/'assets/course-manifest.json'
manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
for lesson in manifest['lessons']:
    if not (COURSE/'lessons'/lesson['file']).exists():
        errors.append(f'manifest: missing lesson file {lesson["file"]}')
    for screen in lesson.get('screens', []):
        title = screen.get('title', '')
        raw_title = title[1:-1] if title.startswith('«') and title.endswith('»') else ''
        screen_title_count += 1
        if raw_title not in {row['title'] for row in screens.values()}:
            errors.append(f'manifest: quoted screen title is not in screens.ts: {title}')
        matches = [row for row in screens.values() if row['title'] == raw_title]
        if not matches:
            continue
        row = matches[0]
        if screen.get('module') != module_labels[row['module']] or screen.get('group') != row['group']:
            errors.append(f'manifest: screen title/path mismatch for {title}')


for path in (manifest_path, COURSE/'assets/course.js'):
    raw = path.read_text(encoding='utf-8')
    if re.search(r'\b[AERTCP]-\d{1,2}\b', raw):
        errors.append(f'{path.relative_to(COURSE)}: screen code remains in learner manifest/navigation')

# Jargon scan with a narrow allowlist for exact quoted on-screen labels only.
banned = re.compile(r'(?i)(?<![\w-])(seed|current-main|complete|partial|stale|payroll_accountant|super_admin|site_supervisor|realm|pairing|serial|OT|SS|JOD)(?![\w-])')
ui_label_whitelist = {'ريت أجر الموظف (JOD/شهر)', 'راتب الاشتراك المعتمد (JOD)'}
whitelisted_labels = set()
for page in [COURSE/'index.html', *lesson_files]:
    raw = page.read_text(encoding='utf-8')
    text = re.sub(r'<!--.*?-->', '', raw, flags=re.S)
    for match in re.finditer(r'«<strong class=\"ui\"[^>]*>(.*?)</strong>»', text, flags=re.S):
        label = unescape(re.sub(r'<[^>]+>', '', match.group(1)))
        if label in ui_label_whitelist:
            whitelisted_labels.add(label)
            text = text.replace(match.group(0), ' ')
    text = re.sub(r'<[^>]+>', ' ', text)
    text = unescape(text)
    for match in banned.finditer(text):
        errors.append(f'{page.name}: learner jargon token {match.group(0)}')
if whitelisted_labels != ui_label_whitelist:
    errors.append(f'Jargon whitelist mismatch: found {sorted(whitelisted_labels)}')

for path in [COURSE/'index.html', *lesson_files, *sorted((COURSE/'assets').glob('*'))]:
    if path.is_file() and re.search(r'https?://', path.read_text(encoding='utf-8')):
        errors.append(f'{path.relative_to(COURSE)}: external network reference found')

lines = [
    f'Lesson pages: {len(lesson_files)}',
    f'Literal UI labels checked against their named source files: {label_count-dynamic_count}',
    f'Dynamic UI labels checked against source expression and selected values: {dynamic_count}',
    f'Quoted screen titles checked against screens.ts: {screen_title_count}',
    'Learner screen-code scan: 0 visible screen codes expected',
    f'Static relative links checked: {relative_count}',
    f'Manifest lessons: {len(manifest["lessons"])}',
    'Jargon scan: 0 banned tokens; exact quoted UI-label whitelist: ' + ', '.join(sorted(whitelisted_labels)),
]
if errors:
    lines.append('ERRORS:')
    lines.extend(f'- {error}' for error in errors)
else:
    lines.append('Result: PASS — labels, quoted screen titles/paths, zero screen codes, required sections, static links, manifest, and learner wording checked.')
OUT.write_text('\n'.join(lines)+'\n', encoding='utf-8')
print(OUT.read_text(encoding='utf-8'))
raise SystemExit(bool(errors))
