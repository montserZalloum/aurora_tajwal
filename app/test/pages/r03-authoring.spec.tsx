import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPatternSchema, putPatternDaysSchema, updatePatternSchema, type PatternRow } from '@tajwal/contracts'
import R03Patterns from '../../src/pages/roster/R03Patterns'
import { SCREENS } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

/** PD-619: R-3 authors patterns; phase-2 spec §4 keeps generated days read-only. */
const SITE = '01JSITE0000000000000JPMC1'
const SHIFT = '01JSHIFT0000000000000001'
const PATTERN = '01JPATTERN0000000000TEST1'
const PERIOD = '2026-05'
const base: PatternRow = {
  id: PATTERN, legal_entity_id: 'TAJWAL', scope_site_id: SITE, scope_department_id: null,
  code: 'M', name_ar: 'نمط تجريبي', name_en: null, period_kind: 'monthly_slice',
  period_start: '2026-05-01', period_end: '2026-05-31', generated_from_cycle_id: null,
  generator_version: null, crew_offset: null, sliced_from_pattern_id: null, authored: true,
  person_id: null, dedup_of_pattern_id: null, period_seconds: 0, work_days: 0, rest_days: 0,
  boundary_split_days: 0, retired_at: null, created_by: 'seed', created_at: '2026-01-01T00:00:00.000Z',
}
let patterns: PatternRow[]
let days: Array<{ roster_pattern_id: string; date: string; day_kind: 'work' | 'rest' | 'public_holiday'; seconds: number; shift_type_id: string | null; boundary_split: boolean; boundary_role: null }>
let writes: Array<{ method: string; path: string; body: unknown }>
let canWrite: boolean
let rejectCreate: boolean
const list = (rows: unknown[], totals: Record<string, number> = {}) => ({ rows, total_row_count: rows.length, totals })
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  patterns = []
  days = []
  writes = []
  canWrite = true
  rejectCreate = false
  vi.stubGlobal('fetch', vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://tajwal.test')
    const method = init.method ?? 'GET'
    const path = url.pathname
    const body = typeof init.body === 'string' ? JSON.parse(init.body) as unknown : undefined
    if (method !== 'GET') writes.push({ method, path, body })
    if (path === '/api/auth/me') return Promise.resolve(response({
      user: { id: 'actor', login: 'hr', display_name: 'الموارد البشرية' }, realm: 'staff', roles: [],
      permissions: canWrite ? ['rostering.pattern.read', 'rostering.pattern.write'] : ['rostering.pattern.read'],
      scopes: [], field_visibility: {},
    }))
    if (path === '/api/sites') return Promise.resolve(response(list([{ id: SITE, name_ar: 'موقع تجريبي' }])))
    if (path === `/api/sites/${SITE}/departments`) return Promise.resolve(response(list([])))
    if (path === '/api/shift-types') return Promise.resolve(response(list([{ id: SHIFT, site_id: SITE, name_ar: 'نهاري', window_start: '06:00:00', window_end: '14:00:00', handover_moment: null, nominal_seconds: 28800, retired_at: null }])))
    if (path === '/api/patterns/duplicates') return Promise.resolve(response(list([])))
    if (path === '/api/patterns' && method === 'GET') return Promise.resolve(response(list(patterns, {
      generated_count: patterns.filter(p => !p.authored).length,
      personal_count: 0,
      period_seconds_total: patterns.reduce((sum, p) => sum + p.period_seconds, 0),
    })))
    if (path === '/api/patterns' && method === 'POST') {
      const parsed = createPatternSchema.safeParse(body)
      expect(parsed.success, `invalid create body: ${JSON.stringify(parsed.error?.issues)}`).toBe(true)
      if (rejectCreate) return Promise.resolve(response({ code: 'PatternConflict', message_ar: 'رمز النمط مستخدم في هذه الفترة', message_en: 'duplicate', details: {}, trace_id: 't' }, 409))
      patterns = [{ ...base, ...parsed.data }, ...patterns]
      return Promise.resolve(response(patterns[0]))
    }
    if (path === `/api/patterns/${PATTERN}` && method === 'PUT') {
      const parsed = updatePatternSchema.safeParse(body)
      expect(parsed.success, `invalid update body: ${JSON.stringify(parsed.error?.issues)}`).toBe(true)
      patterns = patterns.map(p => p.id === PATTERN ? { ...p, ...parsed.data } : p)
      return Promise.resolve(response(patterns[0]))
    }
    if (path === `/api/patterns/${PATTERN}/days` && method === 'GET') return Promise.resolve(response(list(days)))
    if (path === `/api/patterns/${PATTERN}/days` && method === 'PUT') {
      const parsed = putPatternDaysSchema.safeParse(body)
      expect(parsed.success, `invalid days body: ${JSON.stringify(parsed.error?.issues)}`).toBe(true)
      days = parsed.data!.days.map(d => ({ ...d, roster_pattern_id: PATTERN, boundary_split: false, boundary_role: null }))
      patterns = patterns.map(p => p.id === PATTERN ? {
        ...p,
        period_seconds: days.reduce((sum, d) => sum + d.seconds, 0),
        work_days: days.filter(d => d.day_kind === 'work').length,
        rest_days: days.filter(d => d.day_kind === 'rest').length,
      } : p)
      return Promise.resolve(response(list(days)))
    }
    return Promise.resolve(response({ code: 'NoRoute', message_ar: 'مسار غير معرّف', message_en: path, details: {}, trace_id: 't' }, 501))
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[`/roster/patterns?period=${PERIOD}&site=${SITE}`]}><R03Patterns screen={SCREENS.find(s => s.id === 'R-3')!} /></MemoryRouter></QueryClientProvider>)
}

describe('R-3 authored pattern writes (PD-619)', () => {
  it('creates a scoped pattern with a contract-valid body and shows the server row', async () => {
    mount()
    fireEvent.click(await screen.findByTestId(TESTIDS.r3.addPattern))
    const dialog = screen.getByTestId(TESTIDS.r3.createDialog)
    fireEvent.change(within(dialog).getByTestId(TESTIDS.r3.department), { target: { value: 'site-wide' } })
    fireEvent.change(within(dialog).getByTestId(TESTIDS.r3.code), { target: { value: 'NEW' } })
    fireEvent.change(within(dialog).getByTestId(TESTIDS.r3.name), { target: { value: 'نمط جديد' } })
    fireEvent.click(within(dialog).getByTestId(TESTIDS.r3.save))
    await waitFor(() => expect(writes.some(w => w.method === 'POST' && w.path === '/api/patterns')).toBe(true))
    expect(await screen.findByText('نمط جديد')).not.toBeNull()
  })

  it('edits an authored header and one dated work day; list hours come from the refreshed server row', async () => {
    patterns = [{ ...base }]
    mount()
    fireEvent.click(await screen.findByTestId(TESTIDS.r3.row))
    const detail = screen.getByTestId(TESTIDS.r3.detailsDialog)
    fireEvent.click(within(detail).getByTestId(TESTIDS.r3.edit))
    const edit = screen.getByTestId(TESTIDS.r3.editDialog)
    fireEvent.change(within(edit).getByTestId(TESTIDS.r3.name), { target: { value: 'نمط محدّث' } })
    fireEvent.click(within(edit).getByTestId(TESTIDS.r3.save))
    await waitFor(() => expect(writes.some(w => w.method === 'PUT' && w.path === `/api/patterns/${PATTERN}`)).toBe(true))
    fireEvent.click(within(detail).getByTestId(TESTIDS.r3.editDays))
    const dayDialog = screen.getByTestId(TESTIDS.r3.daysDialog)
    fireEvent.change(within(dayDialog).getByTestId(TESTIDS.r3.dayDate), { target: { value: '2026-05-04' } })
    fireEvent.change(within(dayDialog).getByTestId(TESTIDS.r3.dayKind), { target: { value: 'work' } })
    await within(dayDialog).findByRole('option', { name: 'نهاري' })
    fireEvent.change(within(dayDialog).getByTestId(TESTIDS.r3.shiftType), { target: { value: SHIFT } })
    fireEvent.click(within(dayDialog).getByTestId(TESTIDS.r3.saveDay))
    await waitFor(() => expect(writes.some(w => w.method === 'PUT' && w.path === `/api/patterns/${PATTERN}/days`)).toBe(true))
    await waitFor(() => expect(screen.getByTestId(TESTIDS.r3.row).textContent).toContain('8.0'))
    expect(await within(detail).findByText('04/05')).not.toBeNull()
    fireEvent.click(within(detail).getByTestId(TESTIDS.r3.editDays))
    const restDialog = screen.getByTestId(TESTIDS.r3.daysDialog)
    fireEvent.change(within(restDialog).getByTestId(TESTIDS.r3.dayKind), { target: { value: 'rest' } })
    fireEvent.click(within(restDialog).getByTestId(TESTIDS.r3.saveDay))
    await waitFor(() => expect(screen.getByTestId(TESTIDS.r3.row).textContent).toContain('0.0'))
  })

  it('hides authoring controls without pattern write permission and shows server validation in Arabic', async () => {
    canWrite = false
    patterns = [{ ...base }]
    mount()
    await screen.findByTestId(TESTIDS.r3.row)
    expect(screen.queryByTestId(TESTIDS.r3.addPattern)).toBeNull()
    fireEvent.click(screen.getByTestId(TESTIDS.r3.row))
    expect(within(screen.getByTestId(TESTIDS.r3.detailsDialog)).queryByTestId(TESTIDS.r3.editDays)).toBeNull()
    cleanup()
    canWrite = true
    rejectCreate = true
    mount()
    fireEvent.click(await screen.findByTestId(TESTIDS.r3.addPattern))
    const dialog = screen.getByTestId(TESTIDS.r3.createDialog)
    fireEvent.change(within(dialog).getByTestId(TESTIDS.r3.department), { target: { value: 'site-wide' } })
    fireEvent.change(within(dialog).getByTestId(TESTIDS.r3.code), { target: { value: 'NEW' } })
    fireEvent.change(within(dialog).getByTestId(TESTIDS.r3.name), { target: { value: 'نمط جديد' } })
    fireEvent.click(within(dialog).getByTestId(TESTIDS.r3.save))
    expect(await within(dialog).findByText('رمز النمط مستخدم في هذه الفترة')).not.toBeNull()
  })
})
