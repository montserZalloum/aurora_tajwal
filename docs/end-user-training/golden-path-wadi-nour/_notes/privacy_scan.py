from pathlib import Path
import re
import shutil
import subprocess
import zipfile
from xml.etree import ElementTree

from openpyxl import load_workbook

REPO = Path('/Users/montaser/projects/corex-customers/tajwal')
COURSE = REPO / 'docs/end-user-training/golden-path-wadi-nour'
SOURCE_BOOK = REPO / 'docs/files-sent-from-them/Phosphate_Salary_7_2026.xlsx'
RUN = REPO / 'qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
OUT = COURSE / '_notes/privacy-check.txt'


def course_file_text(path: Path) -> str:
    suffix = path.suffix.casefold()
    if suffix == '.xlsx':
        workbook = load_workbook(path, read_only=True, data_only=True)
        return '\n'.join(
            str(value)
            for sheet in workbook.worksheets
            for row in sheet.iter_rows(values_only=True)
            for value in row
            if value is not None
        )
    if suffix == '.pdf':
        pdftotext = shutil.which('pdftotext') or '/opt/homebrew/bin/pdftotext'
        result = subprocess.run([pdftotext, str(path), '-'], check=True, capture_output=True, text=True)
        return result.stdout
    try:
        return path.read_text(encoding='utf-8')
    except UnicodeDecodeError:
        return ''


def source_employee_names(path: Path) -> dict[str, list[str]]:
    """Read candidate names from source workbook columns explicitly headed as a name."""
    workbook = load_workbook(path, read_only=True, data_only=True)
    names: dict[str, list[str]] = {}
    for sheet in workbook.worksheets:
        name_headers: list[tuple[int, int]] = []
        for row_no in range(1, min(sheet.max_row or 1, 10) + 1):
            for col_no, value in enumerate(
                next(sheet.iter_rows(min_row=row_no, max_row=row_no, values_only=True)), 1
            ):
                if not isinstance(value, str):
                    continue
                normalized = value.strip().casefold()
                if 'اسم' in normalized or 'name' in normalized:
                    name_headers.append((row_no, col_no))
        for header_row, col_no in name_headers:
            for row_no in range(header_row + 1, (sheet.max_row or header_row) + 1):
                cell = sheet.cell(row=row_no, column=col_no)
                value = cell.value
                if not isinstance(value, str):
                    continue
                candidate = re.sub(r'\s+', ' ', value).strip()
                folded = candidate.casefold().replace('_', ' ')
                header_like = folded in {
                    'اسم الموظف', 'الاسم الكامل', 'الاسم بالانجليزي', 'اسم الموظف بالانجليزي',
                    'اسم الشركة', 'اسم البنك', 'اسم الجهة', 'اسم المشروع',
                    'employee name', 'employee full name', 'name of employee',
                }
                if len(candidate) >= 4 and len(candidate.split()) >= 2 and not header_like:
                    names.setdefault(candidate, []).append(f'{sheet.title}!{cell.coordinate}')
    return names


def alias_tokens() -> tuple[set[str], set[str]]:
    import json

    data = json.loads((RUN / 'calc/alias-map.json').read_text(encoding='utf-8'))
    rows = data.get('mapping', [])
    aliases = {str(row['alias']) for row in rows if row.get('alias')}
    refs = {
        str(row[key])
        for row in rows
        for key in ('salary_row', 'sheet')
        if row.get(key) is not None and len(str(row[key])) >= 6
    }
    return aliases, refs


def main() -> None:
    files = [path for path in COURSE.rglob('*') if path.is_file() and path != OUT]
    contents = {path: course_file_text(path) for path in files}
    names = source_employee_names(SOURCE_BOOK)
    name_ids = {name: f'workbook-name-{i:03d}' for i, name in enumerate(sorted(names), 1)}
    name_hit_details = {
        path: [name_ids[name] for name in names if name.casefold() in body.casefold()]
        for path, body in contents.items()
        if any(name.casefold() in body.casefold() for name in names)
    }
    name_hits = set(name_hit_details)

    aliases, refs = alias_tokens()
    learner_files = {
        path: body for path, body in contents.items()
        if path == COURSE / 'index.html'
        or path.parent == COURSE / 'lessons'
        or path.parent == COURSE / 'assets'
        or path.parent == COURSE / 'files'
    }
    alias_hits = {
        path for path, body in learner_files.items()
        if any(re.search(rf'(?<![A-Za-z0-9]){re.escape(alias)}(?![A-Za-z0-9])', body, re.I) for alias in aliases)
    }
    ref_hits = {path for path, body in learner_files.items() if any(ref.casefold() in body.casefold() for ref in refs)}

    # Compare sibling course directory names in memory; never persist or print them.
    prior_course_names = {
        path.name for path in COURSE.parent.iterdir()
        if path.is_dir() and path != COURSE and (path / 'index.html').is_file()
    }
    prior_identity_hits = {
        path for path, body in contents.items()
        if any(identity.casefold() in body.casefold() for identity in prior_course_names)
        or any(identity.casefold() in path.as_posix().casefold() for identity in prior_course_names)
    }

    errors = []
    if name_hits:
        errors.append('Source-workbook name match(es) found in the course folder.')
    if alias_hits:
        errors.append('Cohort alias token(s) found in the course folder.')
    if ref_hits:
        errors.append('Mapped source-row/sheet reference(s) found in the course folder.')
    if prior_identity_hits:
        errors.append('Sibling course-folder name found in the course folder.')

    lines = [
        f'Course-folder files scanned: {len(contents)}',
        f'Candidate employee names read privately from source workbook name columns: {len(names)}',
        f'Source-workbook name matches in course folder: {len(name_hits)} file(s)',
        f'Cohort alias matches: {len(alias_hits)} file(s)',
        f'Mapped source-reference matches: {len(ref_hits)} file(s)',
        f'Sibling course-name matches: {len(prior_identity_hits)} file(s)',
    ]
    for path, matched_ids in sorted(name_hit_details.items()):
        lines.append(f'Source-name matches: {path.relative_to(COURSE)} ({", ".join(matched_ids)})')
    for name in sorted(names):
        if name_ids[name] in {token for hits in name_hit_details.values() for token in hits}:
            lines.append(f'{name_ids[name]} source cells: {", ".join(sorted(set(names[name])))}')
    for label, hits in (
        ('Alias match path', alias_hits),
        ('Source-reference match path', ref_hits),
        ('Previous-name match path', prior_identity_hits),
    ):
        lines.extend(f'{label}: {path.relative_to(COURSE)}' for path in sorted(hits))
    if errors:
        lines.extend(['Result: FAIL', *[f'- {error}' for error in errors]])
    else:
        lines.append('Result: PASS — no source employee names, cohort aliases, mapped source references, or sibling course-folder name in the course folder.')
    OUT.write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print(OUT.read_text(encoding='utf-8'))
    raise SystemExit(bool(errors))


if __name__ == '__main__':
    main()
