from pathlib import Path

out = Path('/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/data/fixtures/QP1-synthetic-authorisation-attachment.pdf')
lines = [
    'QP-1 SYNTHETIC QA ATTACHMENT',
    'This is not a customer authorisation or evidence of work.',
    'Alias: QP1-E03; date: 2026-07-25; purpose: A-17 and T-7 QA flow.',
]
def esc(s): return s.replace('\\', '\\\\').replace('(', '\\(').replace(')', '\\)')
stream = 'BT /F1 12 Tf 50 760 Td 18 TL ' + ' '.join(f'({esc(line)}) Tj T*' for line in lines) + ' ET'
objects = [
    b'<< /Type /Catalog /Pages 2 0 R >>',
    b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    f'<< /Length {len(stream.encode())} >>\nstream\n{stream}\nendstream'.encode(),
]
data = b'%PDF-1.4\n'
offsets = [0]
for i, obj in enumerate(objects, 1):
    offsets.append(len(data))
    data += f'{i} 0 obj\n'.encode() + obj + b'\nendobj\n'
xref = len(data)
data += f'xref\n0 {len(offsets)}\n0000000000 65535 f \n'.encode()
data += b''.join(f'{offset:010d} 00000 n \n'.encode() for offset in offsets[1:])
data += f'trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'.encode()
out.write_bytes(data)
out.chmod(0o600)
print(f'{out.name}: {len(data)} bytes')
