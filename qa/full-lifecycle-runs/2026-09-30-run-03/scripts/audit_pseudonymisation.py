#!/usr/bin/env python3
"""Audit Run 03 artifacts against the private alias crosswalk without printing it."""
from __future__ import annotations

import csv
import json
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path('/Users/montaser/projects/corex-customers/tajwal')
RUN = ROOT / 'qa/full-lifecycle-runs/2026-09-30-run-03'
PRIVATE = Path('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03')
MAP = json.loads((PRIVATE / 'alias-map.json').read_text(encoding='utf-8'))['aliases']
AUDIT_PATH = RUN / 'data/pseudonymisation-audit.json'
SCRIPT_PATH = Path(__file__).resolve()
PROOF_TMP = RUN / 'scripts/.guard-proof'
NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}


def xlsx_cells(path: Path) -> list[list[str]]:
    """Read visible cell text with the standard library, avoiding workbook dependencies."""
    with zipfile.ZipFile(path) as archive:
        names = set(archive.namelist())
        shared: list[str] = []
        if 'xl/sharedStrings.xml' in names:
            root = ET.fromstring(archive.read('xl/sharedStrings.xml'))
            shared = [''.join(node.itertext()) for node in root.findall('m:si', NS)]
        rows: list[list[str]] = []
        for name in sorted(n for n in names if n.startswith('xl/worksheets/sheet') and n.endswith('.xml')):
            root = ET.fromstring(archive.read(name))
            for row in root.findall('.//m:sheetData/m:row', NS):
                values: list[str] = []
                for cell in row.findall('m:c', NS):
                    kind = cell.get('t')
                    value = cell.find('m:v', NS)
                    if kind == 's' and value is not None:
                        text = shared[int(value.text or '0')]
                    elif kind == 'inlineStr':
                        inline = cell.find('m:is', NS)
                        text = ''.join(inline.itertext()) if inline is not None else ''
                    else:
                        text = value.text if value is not None and value.text else ''
                    values.append(text)
                rows.append(values)
        return rows


def artifact_text(path: Path) -> str:
    if path.suffix.casefold() == '.xlsx':
        return '\n'.join('\t'.join(row) for row in xlsx_cells(path))
    return path.read_bytes().decode('utf-8', errors='ignore')


names = sorted({str(record['salary_name']).strip() for record in MAP.values() if len(str(record['salary_name']).strip()) >= 4})
private_headers = sorted({str(record['transaction_header']).strip() for record in MAP.values() if len(str(record['transaction_header']).strip()) >= 12})
source_badges = sorted({str(record['transaction_badge']).strip() for record in MAP.values() if len(str(record['transaction_badge']).strip()) >= 4})
aliases = sorted(MAP)
remapped_badges = [f'R03-{9301 + index:04d}' for index in range(len(aliases))]

targets = [
    path for path in RUN.rglob('*')
    if path.is_file() and path not in {AUDIT_PATH, SCRIPT_PATH} and PROOF_TMP not in path.parents
]
name_hits = set()
header_hits = set()
for path in targets:
    content = artifact_text(path).casefold()
    if any(token.casefold() in content for token in names):
        name_hits.add(path)
    if any(token.casefold() in content for token in private_headers):
        header_hits.add(path)

import_path = RUN / 'data/imports/QA-PHX-R03-2026-07-transactions.xlsx'
rows = xlsx_cells(import_path)
employee_headers = [row[0] for row in rows if row and row[0].startswith('Employee:')]
alias_headers = {alias for alias in aliases if any(alias in header for header in employee_headers)}
badge_headers = {badge for badge in remapped_badges if any(badge in header for header in employee_headers)}
source_badge_headers = {badge for badge in source_badges if any(badge in header for header in employee_headers)}

result = {
    'scope': 'Run 03 public folder text and generated OOXML workbook; raw identity crosswalk remains outside run folder.',
    'files_scanned': len(targets),
    'source_employee_records': len(aliases),
    'private_name_substring_hits': len(name_hits),
    'private_transaction_header_substring_hits': len(header_hits),
    'employee_headers_in_import': len(employee_headers),
    'expected_alias_headers_found': len(alias_headers),
    'remapped_badge_headers_found': len(badge_headers),
    'source_badges_in_import_employee_header_slots': len(source_badge_headers),
    'status': 'PASS' if not name_hits and not header_hits and len(employee_headers) == len(aliases) and len(alias_headers) == len(aliases) and len(badge_headers) == len(aliases) and not source_badge_headers else 'FAIL',
}
AUDIT_PATH.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(f"PSEUDONYMISATION AUDIT {result['status']}; files_scanned={result['files_scanned']}; source_records={result['source_employee_records']}; private_name_hits={result['private_name_substring_hits']}; private_header_hits={result['private_transaction_header_substring_hits']}; aliases={result['expected_alias_headers_found']}; remapped_badges={result['remapped_badge_headers_found']}; source_badges_in_header_slots={result['source_badges_in_import_employee_header_slots']}")
if result['status'] != 'PASS':
    sys.exit(1)
