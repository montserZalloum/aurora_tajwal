import { describe, expect, it } from 'vitest'
import {
  asciiDigits, buildBody, checkRows, mergePasted, parsePaste, rowsFromStored, type EditorRow,
} from '../../src/pages/roster/R09/declaration-editor'

/**
 * R-9's declaration editor without the page: the paste parser, the merge into the table,
 * the body `POST …/import` receives, and the checks — which are `importDeclarationSchema`'s
 * own, so a batch the editor passes is one the API accepts.
 */

const SCOPE = { contractId: '01JCONTRACT00000MAINT0001', deptId: '01JDEPT000000000MAINT0001', period: '2026-05' }

const row = (code: string, duty: string, heads: string, key = code || Math.random().toString()): EditorRow => ({
  key, code, duty, heads,
})

describe('parsePaste', () => {
  it('reads Excel’s tab-separated lines as code, duty, heads — and drops the header line', () => {
    const { rows, skipped } = parsePaste('رمز\tسلسلة الدوام\tعدد الموظفين\nD\t12*2\t24\nOFF\t\t6\n')
    expect(rows.map((r) => [r.code, r.duty, r.heads])).toEqual([['D', '12*2', '24'], ['OFF', '', '6']])
    expect(skipped).toEqual([])
  })

  it('takes two columns as code and heads, commas and semicolons, and Arabic-Indic digits', () => {
    const { rows } = parsePaste('N,8\nD;12*2;٢٤')
    expect(rows.map((r) => [r.code, r.duty, r.heads])).toEqual([['N', '', '8'], ['D', '12*2', '24']])
  })

  it('reports a line it cannot read instead of guessing at it', () => {
    const { rows, skipped } = parsePaste('D\t12*2\t24\nstray\nA\tB\tC\t4')
    expect(rows).toHaveLength(1)
    expect(skipped).toEqual(['stray', 'A\tB\tC\t4'])
  })
})

describe('mergePasted', () => {
  it('replaces the values of a code the table holds, appends a new one, and drops blank lines', () => {
    const current = [row('D', '12*2', '24', 'k1'), row('', '', '', 'blank')]
    const merged = mergePasted(current, [row('D', '12*2', '30', 'p1'), row('N', '6*1', '8', 'p2')])
    expect(merged.map((r) => [r.key, r.code, r.heads])).toEqual([['k1', 'D', '30'], ['p2', 'N', '8']])
  })
})

describe('buildBody', () => {
  it('sends trimmed codes, null for an empty duty string, integers, and the scope it was given', () => {
    const body = buildBody(SCOPE, [row(' D ', ' 12*2 ', '٢٤'), row('OFF', '', '6'), row('', '', '')], '  MP-05 ')
    expect(body).toEqual({
      commercial_contract_id: SCOPE.contractId,
      department_id: SCOPE.deptId,
      period: SCOPE.period,
      rows: [
        { declared_shift_code: 'D', duty_string: '12*2', declared_headcount: 24, raw_source: { entered_via: 'R-9' } },
        { declared_shift_code: 'OFF', duty_string: null, declared_headcount: 6, raw_source: { entered_via: 'R-9' } },
      ],
      import_batch_ref: 'MP-05',
    })
  })

  it('never carries a mapping — the import has no field for one', () => {
    const body = buildBody(SCOPE, [row('D', '', '1')], '')
    expect(Object.keys(body.rows[0]!)).not.toContain('mapped_pattern_id')
  })
})

describe('checkRows', () => {
  it('passes a clean batch', () => {
    expect(checkRows(SCOPE, [row('D', '12*2', '24'), row('OFF', '', '0')], '').ok).toBe(true)
  })

  it('says a «12*2» typed as the code is a duty string in the wrong column', () => {
    const check = checkRows(SCOPE, [row('12*2', '', '24', 'k')], '')
    expect(check.ok).toBe(false)
    expect(check.rows.get('k')?.code).toMatch(/سلسلة دوام وليست رمز عميل/)
  })

  it('refuses the same code twice, on the second occurrence only', () => {
    const check = checkRows(SCOPE, [row('D', '', '1', 'a'), row('N', '', '1', 'b'), row('D', '', '2', 'c')], '')
    expect(check.rows.get('a')).toBeUndefined()
    expect(check.rows.get('c')?.code).toMatch(/مكرر/)
  })

  it('names a malformed duty string, a missing or fractional count, and an empty batch', () => {
    const check = checkRows(SCOPE, [row('D', '12x2', '', 'a'), row('N', '', '2.5', 'b')], '')
    expect(check.rows.get('a')?.duty).toMatch(/ساعات\*ورديات/)
    expect(check.rows.get('a')?.heads).toMatch(/عدد الموظفين المعلن/)
    expect(check.rows.get('b')?.heads).toMatch(/عدد صحيح/)
    expect(checkRows(SCOPE, [row('', '', '')], '').batch).toEqual(['أدخل صفاً واحداً على الأقل'])
  })
})

describe('rowsFromStored / asciiDigits', () => {
  it('starts from the stored rows, or from one empty line', () => {
    expect(rowsFromStored([]).map((r) => r.code)).toEqual([''])
    expect(rowsFromStored([{ declared_shift_code: 'D', duty_string: null, declared_headcount: 3 }]).map((r) => [r.code, r.duty, r.heads]))
      .toEqual([['D', '', '3']])
    expect(asciiDigits('٠١٢٣٤٥٦٧٨٩ ۱۲')).toBe('0123456789 12')
  })
})
