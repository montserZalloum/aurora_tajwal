import { dutyString, importDeclarationSchema, type ImportDeclarationInput } from '@tajwal/contracts'

/**
 * R-9's declaration editor, the part with no React in it: the rows an operator types or
 * pastes, the checks they must pass, and the exact body `POST …/import` receives.
 *
 * The checks ARE the API's: the draft body is run through `importDeclarationSchema` itself
 * (the same schema `zodBody` applies to the request), so the editor can never accept a
 * batch the server refuses, nor refuse one it accepts. What this file adds is the Arabic
 * sentence per cell — and one hint the schema cannot give: a «12*2» typed as the CODE is a
 * duty string in the wrong column (the Q-30 seed row), not merely a malformed code.
 */

/** One editable line. Every field is the raw text, so a half-typed value is still a value. */
export type EditorRow = {
  key: string
  code: string
  duty: string
  heads: string
  /** The pasted line this row came from, kept as `raw_source` evidence. */
  line?: string
}

export type RowErrors = Partial<Record<'code' | 'duty' | 'heads', string>>

export type EditorCheck = {
  /** Keyed by `EditorRow.key`. */
  rows: Map<string, RowErrors>
  /** Errors about the batch as a whole (no rows, too many rows). */
  batch: string[]
  ok: boolean
}

let keySeq = 0
export const newRowKey = () => `r${++keySeq}`

export const blankRow = (): EditorRow => ({ key: newRowKey(), code: '', duty: '', heads: '' })

const ARABIC_INDIC = /[٠-٩۰-۹]/g
/** Excel in Arabic locales copies «٢٤»; the API takes 24. */
export function asciiDigits(text: string): string {
  return text.replace(ARABIC_INDIC, (d) => String((d.charCodeAt(0) & 0xf) % 10))
}

/** A line nobody typed anything on is not a row, and is left out of the batch. */
export const isBlank = (row: EditorRow) => !row.code.trim() && !row.duty.trim() && !row.heads.trim()

/** True when a value is a duty string — `<hours>*<shifts>` — as the client writes one. */
export const looksLikeDuty = (text: string) => dutyString.safeParse(text.trim()).success

// ── paste ────────────────────────────────────────────────────────────────────

export type PasteResult = { rows: EditorRow[]; skipped: string[] }

/**
 * Lines copied from Excel: tab-separated (Excel's own clipboard), or comma/semicolon for a
 * CSV opened in a text editor. Columns are `code, duty, heads` or `code, heads`. A first
 * line whose last column is not a number is the sheet's header and is dropped; any other
 * line with one column or more than three is reported, not guessed at.
 */
export function parsePaste(text: string): PasteResult {
  const rows: EditorRow[] = []
  const skipped: string[] = []
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '')
  lines.forEach((line, index) => {
    const separator = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ','
    const cells = line.split(separator).map((cell) => cell.trim())
    while (cells.length > 0 && cells.at(-1) === '') cells.pop()
    const last = asciiDigits(cells.at(-1) ?? '')
    if (index === 0 && !/^\d+$/.test(last)) return
    if (cells.length === 3) {
      rows.push({ key: newRowKey(), code: cells[0] ?? '', duty: cells[1] ?? '', heads: last, line })
    } else if (cells.length === 2) {
      rows.push({ key: newRowKey(), code: cells[0] ?? '', duty: '', heads: last, line })
    } else {
      skipped.push(line)
    }
  })
  return { rows, skipped }
}

/**
 * Pasted rows into the table: a code the table already holds takes the pasted values in
 * place (the client's sheet is the newer statement of it); a new code is appended. A code
 * pasted twice lands twice, and the duplicate check names it.
 */
export function mergePasted(current: readonly EditorRow[], pasted: readonly EditorRow[]): EditorRow[] {
  const next = current.filter((row) => !isBlank(row))
  const consumed = new Set<number>()
  for (const row of pasted) {
    const index = next.findIndex((candidate, i) => !consumed.has(i) && candidate.code.trim() === row.code.trim())
    if (index === -1) {
      next.push(row)
      consumed.add(next.length - 1)
    } else {
      next[index] = { ...row, key: next[index]!.key }
      consumed.add(index)
    }
  }
  return next
}

// ── the body, and its check ──────────────────────────────────────────────────

export type Scope = { contractId: string; deptId: string; period: string }

/** The rows that go up — blanks dropped — each paired with the editor row it came from. */
function filled(rows: readonly EditorRow[]) {
  return rows.filter((row) => !isBlank(row))
}

export function buildBody(scope: Scope, rows: readonly EditorRow[], batchRef: string): ImportDeclarationInput {
  return {
    commercial_contract_id: scope.contractId,
    department_id: scope.deptId,
    period: scope.period,
    rows: filled(rows).map((row) => {
      const heads = asciiDigits(row.heads.trim())
      return {
        declared_shift_code: row.code.trim(),
        duty_string: row.duty.trim() === '' ? null : row.duty.trim(),
        // A non-number goes up as NaN only in theory — `checkRows` refuses it first.
        declared_headcount: /^\d+$/.test(heads) ? Number(heads) : Number.NaN,
        raw_source: row.line ? { entered_via: 'R-9', pasted_line: row.line } : { entered_via: 'R-9' },
      }
    }),
    import_batch_ref: batchRef.trim() === '' ? null : batchRef.trim(),
  }
}

const MESSAGES = {
  codeEmpty: 'أدخل رمز العميل',
  codeIsDuty: 'هذه سلسلة دوام وليست رمز عميل — انقلها إلى عمود «سلسلة الدوام» واكتب رمز العميل (مثل D)',
  codeShape: 'رمز العميل حروف لاتينية وأرقام فقط (ويُسمح بـ . _ -) — بلا مسافات ولا *',
  codeDuplicate: 'الرمز مكرر في هذه الدفعة — لكل رمز صف واحد',
  duty: 'سلسلة الدوام تُكتب ساعات*ورديات، مثل 12*2 أو 6*1',
  headsEmpty: 'أدخل عدد الموظفين المعلن',
  heads: 'عدد الموظفين المعلن عدد صحيح من 0 إلى 100000',
} as const

export function checkRows(scope: Scope, rows: readonly EditorRow[], batchRef: string): EditorCheck {
  const errors = new Map<string, RowErrors>()
  const batch: string[] = []
  const sent = filled(rows)
  const put = (key: string, field: keyof RowErrors, message: string) => {
    const current = errors.get(key) ?? {}
    if (!current[field]) errors.set(key, { ...current, [field]: message })
  }

  // The two sentences the schema's own messages cannot say, checked first so they win.
  for (const row of sent) {
    if (!row.code.trim()) put(row.key, 'code', MESSAGES.codeEmpty)
    else if (looksLikeDuty(row.code)) put(row.key, 'code', MESSAGES.codeIsDuty)
    if (!row.heads.trim()) put(row.key, 'heads', MESSAGES.headsEmpty)
  }

  const parsed = importDeclarationSchema.safeParse(buildBody(scope, rows, batchRef))
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const [head, index, field] = issue.path
      if (head !== 'rows') continue
      if (typeof index !== 'number') {
        batch.push(sent.length === 0 ? 'أدخل صفاً واحداً على الأقل' : 'الدفعة الواحدة حتى 2000 رمز')
        continue
      }
      const row = sent[index]
      if (!row) continue
      if (field === 'declared_shift_code') {
        put(row.key, 'code', issue.code === 'custom' ? MESSAGES.codeDuplicate : MESSAGES.codeShape)
      } else if (field === 'duty_string') {
        put(row.key, 'duty', MESSAGES.duty)
      } else if (field === 'declared_headcount') {
        put(row.key, 'heads', MESSAGES.heads)
      }
    }
    if (parsed.error.issues.some((issue) => issue.path[0] === 'import_batch_ref')) {
      batch.push('مرجع الدفعة حتى 64 حرفاً')
    }
  }
  return { rows: errors, batch, ok: errors.size === 0 && batch.length === 0 }
}

/** The editor's starting table: what is stored for this period, or one empty line. */
export function rowsFromStored(
  stored: readonly { declared_shift_code: string; duty_string: string | null; declared_headcount: number }[],
): EditorRow[] {
  if (stored.length === 0) return [blankRow()]
  return stored.map((row) => ({
    key: newRowKey(),
    code: row.declared_shift_code,
    duty: row.duty_string ?? '',
    heads: String(row.declared_headcount),
  }))
}
