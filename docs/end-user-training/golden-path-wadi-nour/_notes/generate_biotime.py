from pathlib import Path
from openpyxl import Workbook

ROOT = Path(__file__).resolve().parents[1]
path = ROOT / 'files/wadi-nour-september-2026-biotime.xlsx'
ws = Workbook().active
ws.title = 'Transaction'
ws.append(['Transaction'])
ws.append(['From 2026-09-01 00:00:00 To 2026-10-01 23:59:59'])
ws.append(['Employee: رائد الوادي[88888888] Position: [مشغّل مرافق تدريبية] Department: قسم التشغيل التدريبي[GP-OPS-01]'])
ws.append(['Date','Time','Punch State','Mask','Temperature','Work Code','Work Code Alias','Serial Number','Device Name','Data Sources'])

days = []
days.append(('2026-09-06','12:00:00','18:00:00'))
for day in range(7, 13):
    days.append((f'2026-09-{day:02d}','06:00:00','18:00:00'))
days.append(('2026-09-13','06:00:00','12:00:00'))
days.append(('2026-09-20','12:00:00','18:00:00'))
for day in range(21, 27):
    days.append((f'2026-09-{day:02d}','06:00:00','18:00:00'))
days.append(('2026-09-27','06:00:00','12:00:00'))

for date, start, end in days:
    for time, state in ((start, 'Check In'), (end, 'Check Out')):
        ws.append([date, time, state, None, None, None, None, 'GPBIO001', 'قارئ وادي النور', None])

ws.freeze_panes = 'A5'
ws.auto_filter.ref = f'A4:J{ws.max_row}'
for col, width in {'A':14,'B':12,'C':16,'H':18,'I':24}.items():
    ws.column_dimensions[col].width = width
path.parent.mkdir(parents=True, exist_ok=True)
ws.parent.save(path)
print(f'Created {path.name}: {len(days)} attendance dates, {ws.max_row - 4} event rows')
