import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { actSchema, batchSchema } from '@tajwal/contracts'
import C02ClientMonthly from '../../src/pages/portal/C02ClientMonthly'
import { SCREENS } from '../../src/nav/screens'
import { SEGMENT_ORIGIN_AR } from '../../src/lib/segment-origin'
import { installPortalMock, PORTAL_IDS } from './portal-approval-fixtures'

const C2 = SCREENS.find((entry) => entry.id === 'C-2')!

function mount(entry = C2.path) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[entry]}><C02ClientMonthly screen={C2} /></MemoryRouter></QueryClientProvider>)
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('C-2 client approval by sheet', () => {
  it.each([
    { state: 'completed', atClient: false, label: 'مكتمل' },
    { state: 'returned', atClient: false, label: 'معاد إلى محطة سابقة' },
    { state: 'returned', atClient: true, label: 'معاد إلى ممثل العميل' },
    { state: 'no_chain', atClient: false, label: 'لا يوجد مسار اعتماد' },
    { state: 'unsigned', atClient: false, label: 'لم يصل بعد' },
    { state: 'at_station', atClient: false, label: 'بانتظار محطة أخرى' },
    { state: 'at_station', atClient: true, label: 'ممثل العميل' },
  ] as const)('uses truthful station copy for $state (at client: $atClient)', async ({ state, atClient, label }) => {
    installPortalMock('monthly', undefined, { sheetOverrides: {
      state, at_client_station: atClient, action_station_id: atClient ? PORTAL_IDS.clientStation : null,
    } })
    mount()

    const sheets = await screen.findAllByTestId('c2-sheet')
    const sheet = sheets.find((card) => card.getAttribute('data-row-key') === PORTAL_IDS.internalSheet)!
    expect(within(sheet).getByText(`المحطة: ${label}`)).toBeTruthy()
    if (!atClient) {
      expect(within(sheet).queryByTestId('c2-approve-open')).toBeNull()
      expect(within(sheet).queryByTestId('c2-reject-open')).toBeNull()
    }
  })

  it('reads the Amman month and renders read-only worker rows with one card per sheet', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-08-31T22:30:00Z'))
    const mock = installPortalMock('monthly')
    mount()

    await screen.findAllByText('عامل اختبار')
    const request = mock.calls.find((call) => call.method === 'GET' && call.path.includes('/sheets/monthly'))!
    expect(new URL(request.url, 'http://portal.test').searchParams.get('period')).toBe('2026-09')
    expect(screen.getAllByTestId('c2-sheet')).toHaveLength(4)
    expect(screen.getAllByTestId('c2-approve-open')).toHaveLength(2)
    expect(screen.getAllByTestId('c2-reject-open')).toHaveLength(2)
    expect(screen.getByTestId('c2-changes').textContent).toContain('عامل اختبار: ٨٫٠ ← ٧٫٠ ساعة')
    expect(screen.getByText('عمل إضافي غير مصرَّح')).toBeTruthy()
    expect(screen.getByText(/لم يصل بعد/)).toBeTruthy()
    expect(screen.getByText(/بانتظار محطة أخرى/)).toBeTruthy()
    expect(screen.getByText('١ من ٢')).toBeTruthy()
    expect(screen.getByTestId('screen-c2').querySelector('main')?.className).toContain('text-sm')
    expect((screen.getAllByTestId('c2-approve-open')[0] as HTMLButtonElement).className).toContain('min-h-[44px]')
    expect(screen.queryByText('تعديل')).toBeNull()
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('restores the month and department from the portal deep link', async () => {
    const mock = installPortalMock('monthly')
    mount(`${C2.path}?department_id=${PORTAL_IDS.department}&period=2026-08`)
    await screen.findAllByText('عامل اختبار')
    const request = mock.calls.find((call) => call.method === 'GET' && call.path.includes('/sheets/monthly'))!
    const query = new URL(request.url, 'http://portal.test').searchParams
    expect(query.get('department_id')).toBe(PORTAL_IDS.department)
    expect(query.get('period')).toBe('2026-08')
  })

  it('posts a schema-valid sheet approval with the selected route', async () => {
    const mock = installPortalMock('monthly')
    mount()
    await screen.findAllByText('عامل اختبار')

    fireEvent.click(screen.getAllByTestId('c2-approve-open')[0]!)
    const confirm = await screen.findByTestId('dialog-confirm')
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(confirm)

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'POST' && call.path.endsWith('/act'))).toBe(true))
    const call = mock.calls.find((item) => item.method === 'POST' && item.path.endsWith('/act'))!
    expect(actSchema.parse(call.body)).toMatchObject({ subject_ref: PORTAL_IDS.sheet, route: [PORTAL_IDS.finalStation] })
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('keeps reject disabled until a requires-note reason has three trimmed characters', async () => {
    installPortalMock('monthly')
    mount()
    await screen.findAllByText('عامل اختبار')
    fireEvent.click(screen.getAllByTestId('c2-reject-open')[0]!)
    fireEvent.change(await screen.findByTestId('c2-reject-reason'), { target: { value: PORTAL_IDS.reason } })
    const note = screen.getByTestId('c2-reject-note')
    const confirm = screen.getByTestId('dialog-confirm') as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.change(note, { target: { value: ' أ ' } })
    expect(confirm.disabled).toBe(true)
    fireEvent.change(note, { target: { value: 'لا' } })
    expect(confirm.disabled).toBe(true)
    fireEvent.change(note, { target: { value: 'أ ب' } })
    expect(confirm.disabled).toBe(false)
  })

  it('batches sheets for the selected month using the server count, receipt and full date range', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-08-31T22:30:00Z'))
    const mock = installPortalMock('monthly')
    mount()
    await screen.findAllByText('عامل اختبار')

    fireEvent.click(screen.getByTestId('c2-batch'))
    await waitFor(() => expect(mock.calls.some((call) => call.method === 'GET' && call.path.includes('with_receipt=true'))).toBe(true))
    fireEvent.change(await screen.findByTestId('c2-batch-reason'), { target: { value: 'اعتماد كشوف الشهر بعد المراجعة' } })
    const confirm = await screen.findByTestId('dialog-confirm')
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(confirm)

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'POST' && call.path.endsWith('/batch'))).toBe(true))
    const call = mock.calls.find((item) => item.method === 'POST' && item.path.endsWith('/batch'))!
    expect(batchSchema.parse(call.body)).toMatchObject({
      scope: { department_id: PORTAL_IDS.department, date_from: '2026-09-01', date_to: '2026-09-30' },
      expected_count: 1,
      filter: { exclude_flagged: true },
      reason: 'اعتماد كشوف الشهر بعد المراجعة',
      route: [PORTAL_IDS.finalStation],
      view_receipt_id: PORTAL_IDS.receipt,
    })
    expect(mock.validationFailures).toHaveLength(0)
  })
})

/**
 * PD-673 R1/D2 — the approver is signing HOURS, so the worker row has to show WHERE the
 * time came from, and an accepted roster suggestion has to stay visibly «accepted by a
 * supervisor» right up to the browser instead of arriving as an anonymous total.
 */
describe('C-2 shows the segments behind the hours, with their origin (PD-673 R1/D2)', () => {
  it('renders each served segment with its Amman clocks and its origin in words', async () => {
    const mock = installPortalMock('monthly')
    mount()
    await screen.findAllByText('عامل اختبار')

    // The worker table lives inside a collapsed `<details>` per sheet — open the sheets
    // whose rows the case reads rather than assuming the table is mounted.
    const sheets = screen.getAllByTestId('c2-sheet')
    for (const sheet of sheets) fireEvent.click(within(sheet).getByText(/صفوف العاملين/))

    const workerRow = within(sheets[0]!).getAllByTestId('c2-worker-row')[0]!
    expect(
      workerRow.getAttribute('data-row-key'),
      'a worker row must be addressable by the served attendance_record_id, never by position',
    ).toBe(PORTAL_IDS.worker)
    expect(workerRow.querySelector('[data-col-key="hours"]')?.textContent, 'the served payable_seconds is not rendered').toContain('8')

    const deviceSegments = within(workerRow).getAllByTestId('c2-worker-segment')
    expect(deviceSegments.length, 'the worker row\'s served segments are not rendered').toBe(2)
    // 05:00Z and 13:00Z are 08:00 and 16:00 in Amman — never the browser's own zone.
    expect(deviceSegments[0]!.textContent).toContain('08:00')
    expect(deviceSegments[0]!.textContent).toContain('16:00')
    expect(
      within(deviceSegments[0]!).getByTestId('c2-worker-segment-origin').textContent,
      'the device origin must be shown in words, never as the enum key `device`',
    ).toBe(SEGMENT_ORIGIN_AR.device)

    // D2's case: the flagged worker's second segment is an ACCEPTED ROSTER SUGGESTION.
    const flaggedRow = within(sheets[1]!).getAllByTestId('c2-worker-row')[0]!
    expect(flaggedRow.getAttribute('data-row-key')).toBe(PORTAL_IDS.flaggedWorker)
    const origins = within(flaggedRow).getAllByTestId('c2-worker-segment-origin').map((node) => node.textContent)
    expect(origins, 'the flagged worker row\'s served segments are not rendered').toEqual([
      SEGMENT_ORIGIN_AR.device,
      SEGMENT_ORIGIN_AR.roster_suggestion_accepted,
    ])
    expect(
      within(flaggedRow).getByText(SEGMENT_ORIGIN_AR.roster_suggestion_accepted),
      'an accepted roster suggestion must stay visibly «accepted by a supervisor» in the client portal too, not read as a device punch',
    ).toBeTruthy()

    // Rendered-text rules over the open worker tables: no raw ULID, no enum key, no
    // internal ref, and the segment id never leaks as text.
    const rendered = sheets[0]!.textContent ?? ''
    expect(rendered, 'a raw attendance_record_id is rendered text').not.toContain(PORTAL_IDS.worker)
    expect(rendered, 'an enum key is rendered text').not.toContain('roster_suggestion_accepted')
    expect(rendered, 'an internal ref is rendered text').not.toMatch(/PD-673|R\d|§\d/)
    expect(mock.validationFailures, 'the sheet list query was refused by the contracts schema').toHaveLength(0)
  })
})
