from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

run = Path('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04')
source = Path('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/imports/QA-PHX-R03-2026-07-transactions.xlsx')
target = run / 'data/imports/QA-PHX-R04-2026-07-transactions.xlsx'
replacements = {
    'QA-PHX-R03-D1': 'QA-PHX-R04-D1',
    'QA Phoenix BioTime Device R03': 'QA Phoenix BioTime Device R04',
    'R03-9301': 'R04-9401',
    'R03-9302': 'R04-9402',
    'R03-9303': 'R04-9403',
    'R03-9304': 'R04-9404',
}

target.parent.mkdir(parents=True, exist_ok=True)
with ZipFile(source) as original, ZipFile(target, 'w', ZIP_DEFLATED) as rewritten:
    for item in original.infolist():
        contents = original.read(item.filename)
        if item.filename.endswith(('.xml', '.rels')):
            for before, after in replacements.items():
                contents = contents.replace(before.encode(), after.encode())
        rewritten.writestr(item, contents)

for before, after in replacements.items():
    print(f'{before} -> {after}')
print(f'output={target} bytes={target.stat().st_size}')
