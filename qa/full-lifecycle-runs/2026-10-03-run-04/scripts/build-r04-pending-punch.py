from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile
from xml.etree import ElementTree as ET

source = Path('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04/data/imports/QA-PHX-R04-2026-07-transactions.xlsx')
target = Path('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r04/R04-qa-pending-out-only.xlsx')
ns = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
ET.register_namespace('', ns['m'])
ET.register_namespace('r', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships')
ET.register_namespace('x14ac', 'http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac')


def set_inline(cell, value):
    cell.attrib['t'] = 'inlineStr'
    for child in list(cell):
        if child.tag.endswith('}v') or child.tag.endswith('}is'):
            cell.remove(child)
    inline = ET.SubElement(cell, f"{{{ns['m']}}}is")
    text = ET.SubElement(inline, f"{{{ns['m']}}}t")
    text.text = value

with ZipFile(source, 'r') as original:
    sheet = ET.fromstring(original.read('xl/worksheets/sheet1.xml'))
    dimension = sheet.find('m:dimension', ns)
    if dimension is None:
        raise SystemExit('BioTime template has no worksheet dimension')
    dimension.set('ref', 'A1:J5')
    sheet_data = sheet.find('m:sheetData', ns)
    rows = list(sheet_data.findall('m:row', ns))
    for row in rows:
        if int(row.get('r', '0')) > 5:
            sheet_data.remove(row)
    cells = {cell.get('r'): cell for cell in sheet_data.findall("m:row[@r='3']/m:c", ns)}
    row5 = {cell.get('r'): cell for cell in sheet_data.findall("m:row[@r='5']/m:c", ns)}
    needed = ['A3', 'A5', 'B5', 'C5', 'H5', 'I5']
    if any(name not in cells and name == 'A3' for name in needed) or not all(name in row5 for name in ['A5','B5','C5','H5','I5']):
        raise SystemExit('BioTime template did not contain expected header/event cells')
    set_inline(cells['A3'], 'Employee: موظف QA-E02 تجريبي [R04-9402] Position: [QA Worker] Department: QA-PHX-R04-D1[QA-DEPT-01]')
    set_inline(row5['A5'], '2026-07-29')
    set_inline(row5['B5'], '12:00')
    set_inline(row5['C5'], 'Check Out')
    set_inline(row5['H5'], 'QA-PHX-R04-D1')
    set_inline(row5['I5'], 'QA Phoenix BioTime Device R04')
    target.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(target, 'w', ZIP_DEFLATED) as result:
        for item in original.infolist():
            payload = ET.tostring(sheet, encoding='utf-8', xml_declaration=True) if item.filename == 'xl/worksheets/sheet1.xml' else original.read(item.filename)
            result.writestr(item, payload)
print(f'created={target.name} bytes={target.stat().st_size} event=QA-E02|2026-07-29|12:00|Check Out')
