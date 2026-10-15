import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const runDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outputPath = path.join(runDir, 'data/stage2-shut0405-overtime-authorization-qa.pdf')
const lines = [
  'SHUT0405 | 13 Apr to 17 May 2026',
  'QA-only overtime authorization support',
  'This synthetic attachment supports the isolated UI coverage run.',
  'It is not a client request, client approval, or evidence of actual work.',
  'One A-17 person-day ceiling is entered for each exact REF date above 12 hours.',
  'Each ceiling equals the synthetic sidecar-derived attendance excess.',
  'Expected scope: 31 person-days and 136.5 hours across the shutdown subset.',
  'Source: SHUT-2026-04_05-SYNTHETIC.xlsx; all punches are synthetic.',
]
const content = [
  'BT', '/F1 19 Tf', '72 720 Td', `(${lines[0]}) Tj`, '/F1 13 Tf',
  ...lines.slice(1).flatMap(line => ['0 -28 Td', `(${line.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)')}) Tj`]), 'ET',
].join('\n')
const objects = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  `<< /Length ${Buffer.byteLength(content, 'ascii')} >>\nstream\n${content}\nendstream`,
]
let pdf = '%PDF-1.4\n'
const offsets = [0]
for (let index = 0; index < objects.length; index += 1) {
  offsets.push(Buffer.byteLength(pdf, 'ascii'))
  pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`
}
const xrefOffset = Buffer.byteLength(pdf, 'ascii')
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, Buffer.from(pdf, 'ascii'), { mode: 0o600 })
process.stdout.write(`${outputPath}\n`)
