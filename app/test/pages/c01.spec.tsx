import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { actSchema, batchSchema, rejectSchema } from '@tajwal/contracts'
import C01ClientDaily from '../../src/pages/portal/C01ClientDaily'
import { SCREENS } from '../../src/nav/screens'
import { installPortalMock, PORTAL_IDS } from './portal-approval-fixtures'

const C1 = SCREENS.find((entry) => entry.id === 'C-1')!

function mount(entry = C1.path) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[entry]}><C01ClientDaily screen={C1} /></MemoryRouter></QueryClientProvider>)
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('C-1 client approval by sheet', () => {
  it('shows the served sheet path and renders actions per sheet rather than per worker', async () => {
    const mock = installPortalMock('daily')
    mount()

    await screen.findAllByText('عامل اختبار')
    expect(screen.getByTestId('screen-c1')).toBeTruthy()
    expect(screen.getAllByTestId('c1-sheet')).toHaveLength(4)
    expect(screen.getAllByTestId('c1-approve-open')).toHaveLength(2)
    expect(screen.getAllByTestId('c1-reject-open')).toHaveLength(2)
    expect(screen.getAllByTestId('c1-approval-path').length).toBe(4)
    const changed = screen.getByTestId('c1-changes')
    expect(changed.textContent).toContain('تغيّر بعد إرساله إليك')
    expect(changed.textContent).toContain('عامل اختبار: ٨٫٠ ← ٧٫٠ ساعة')
    expect(screen.getByText(/لم يصل بعد/)).toBeTruthy()
    expect(screen.getByText(/بانتظار محطة أخرى/)).toBeTruthy()
    expect(screen.getByText('١ من ٢')).toBeTruthy()
    expect(screen.getByText('عمل إضافي غير مصرَّح')).toBeTruthy()
    const departmentPicker = screen.getByTestId('c1-department')
    expect(Array.from(departmentPicker.querySelectorAll('button')).map((button) => button.textContent?.trim())).toEqual(['قسم الاختبار'])
    expect(screen.getByTestId('c1-batch').textContent).toContain('المؤشّرة: 1')
    fireEvent.click(within(screen.getAllByTestId('c1-sheet')[0]!).getByText(/صفوف العاملين/))
    const workerRow = within(screen.getAllByTestId('c1-sheet')[0]!).getAllByTestId('c1-worker-row')[0]!
    expect(within(workerRow).getByText('8.0')).toBeTruthy()
    expect(screen.getByTestId('screen-c1').querySelector('main')?.className).toContain('text-sm')
    expect((screen.getAllByTestId('c1-approve-open')[0] as HTMLButtonElement).className).toContain('min-h-[44px]')
    expect(mock.calls.some((call) => new URL(call.url, 'http://portal.test').pathname.startsWith('/api/sites/'))).toBe(false)
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('restores daily deep-link filters and requests only the selected server department', async () => {
    const mock = installPortalMock('daily')
    mount(`${C1.path}?department_id=${PORTAL_IDS.department}&date=2026-09-30`)
    await screen.findAllByText('عامل اختبار')
    const request = mock.calls.find((call) => call.method === 'GET' && call.path.includes('/sheets/daily'))!
    const query = new URL(request.url, 'http://portal.test').searchParams
    expect(query.get('department_id')).toBe(PORTAL_IDS.department)
    expect(query.get('date')).toBe('2026-09-30')
    expect(mock.calls.some((call) => new URL(call.url, 'http://portal.test').pathname.startsWith('/api/sites/'))).toBe(false)
  })

  it('shows the served 403 for a department deep link and renders no empty-table state', async () => {
    const outOfScope = '01DEPT00000000000000P5A9'
    const mock = installPortalMock('daily', undefined, { outOfScopeDepartmentId: outOfScope })
    mount(`${C1.path}?department_id=${outOfScope}&date=2026-09-30`)
    await screen.findByText('ليست لديك صلاحية لهذا القسم')
    expect(screen.queryByTestId('c1-sheet')).toBeNull()
    expect(screen.queryByText('لا توجد كشوف في هذه الفترة.')).toBeNull()
    expect(mock.calls.some((call) => new URL(call.url, 'http://portal.test').searchParams.get('department_id') === outOfScope)).toBe(true)
  })

  it('posts a schema-valid per-sheet approval with the selected destination route', async () => {
    const mock = installPortalMock('daily')
    mount()

    await screen.findAllByText('عامل اختبار')
    fireEvent.click(screen.getAllByTestId('c1-approve-open')[0]!)
    const confirm = await screen.findByTestId('dialog-confirm')
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false))
    expect(screen.getByRole('combobox', { name: 'الوجهة التالية' }).getAttribute('data-value')).toBe(PORTAL_IDS.finalStation)
    fireEvent.click(confirm)

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'POST' && call.path.endsWith('/act'))).toBe(true))
    const call = mock.calls.find((item) => item.method === 'POST' && item.path.endsWith('/act'))!
    const body = actSchema.parse(call.body)
    expect(body).toMatchObject({ subject_kind: 'daily_sheet', subject_ref: PORTAL_IDS.sheet, decision: 'approve', route: [PORTAL_IDS.finalStation] })
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('requires a reason and required note, then posts a schema-valid rejection', async () => {
    const mock = installPortalMock('daily')
    mount()

    await screen.findAllByText('عامل اختبار')
    fireEvent.click(screen.getAllByTestId('c1-reject-open')[0]!)
    const reason = await screen.findByTestId('c1-reject-reason')
    fireEvent.change(reason, { target: { value: PORTAL_IDS.reason } })
    const note = screen.getByTestId('c1-reject-note')
    const confirm = screen.getByTestId('dialog-confirm') as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.change(note, { target: { value: ' أ ' } })
    expect(confirm.disabled).toBe(true)
    fireEvent.change(note, { target: { value: 'لا' } })
    expect(confirm.disabled).toBe(true)
    fireEvent.change(note, { target: { value: 'أ ب' } })
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'POST' && call.path.endsWith('/reject'))).toBe(true))
    const call = mock.calls.find((item) => item.method === 'POST' && item.path.endsWith('/reject'))!
    expect(rejectSchema.parse(call.body)).toMatchObject({ station_id: PORTAL_IDS.clientStation, reason_code_id: PORTAL_IDS.reason, note: 'أ ب' })
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('obtains a view receipt before batching and sends the server count, route and receipt', async () => {
    const mock = installPortalMock('daily')
    mount()

    await screen.findAllByText('عامل اختبار')
    fireEvent.click(screen.getByTestId('c1-batch'))
    await waitFor(() => expect(mock.calls.some((call) => call.method === 'GET' && call.path.includes('with_receipt=true'))).toBe(true))
    fireEvent.change(await screen.findByTestId('c1-batch-reason'), { target: { value: 'اعتماد الدفعة بعد المراجعة' } })
    const confirm = await screen.findByTestId('dialog-confirm')
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(confirm)

    await waitFor(() => expect(mock.calls.some((call) => call.method === 'POST' && call.path.endsWith('/batch'))).toBe(true))
    const call = mock.calls.find((item) => item.method === 'POST' && item.path.endsWith('/batch'))!
    expect(batchSchema.parse(call.body)).toMatchObject({
      scope: { department_id: PORTAL_IDS.department },
      expected_count: 1,
      filter: { exclude_flagged: true },
      reason: 'اعتماد الدفعة بعد المراجعة',
      route: [PORTAL_IDS.finalStation],
      view_receipt_id: PORTAL_IDS.receipt,
    })
    expect(mock.validationFailures).toHaveLength(0)
  })

  it('shows delegated history and hides approval controls without act permission', async () => {
    const mock = installPortalMock('daily', ['portals.client.view'])
    mount()

    await screen.findAllByText('عامل اختبار')
    expect(screen.queryByTestId('c1-approve-open')).toBeNull()
    expect(screen.queryByTestId('c1-reject-open')).toBeNull()
    expect(mock.calls.some((call) => call.path.endsWith('/workflow-reasons'))).toBe(false)

    expect(screen.getAllByTestId('c1-history-open').length).toBeGreaterThan(0)
    expect(mock.calls.some((call) => call.path.endsWith('/history'))).toBe(false)
  })
})

describe('C-1 history', () => {
  it('renders the served delegate name from the history response', async () => {
    installPortalMock('daily')
    mount()
    await screen.findAllByText('عامل اختبار')
    fireEvent.click(screen.getAllByTestId('c1-history-open')[0]!)
    const history = await screen.findByTestId('c1-history')
    expect(within(history).getAllByTestId('c1-history-row')).toHaveLength(1)
    await screen.findByText(/نيابةً عن م\. زياد حدادين/)
    expect(within(history).getByText('مراجعة ساعات العمل')).toBeTruthy()
  })

  it('shows the Arabic count-mismatch response verbatim and re-reads the sheet scope', async () => {
    const mock = installPortalMock('daily', undefined, { batchStatus: 409 })
    mount()
    await screen.findAllByText('عامل اختبار')
    fireEvent.click(screen.getByTestId('c1-batch'))
    await waitFor(() => expect(mock.calls.some((call) => call.method === 'GET' && call.path.includes('with_receipt=true'))).toBe(true))
    fireEvent.change(await screen.findByTestId('c1-batch-reason'), { target: { value: 'اعتماد الدفعة بعد المراجعة' } })
    fireEvent.click(await screen.findByTestId('dialog-confirm'))
    await screen.findByText('تغيّر عدد الكشوف منذ تثبيت العرض')
    await waitFor(() => expect(mock.calls.filter((call) => call.method === 'GET' && call.path.includes('/sheets/daily')).length).toBeGreaterThan(2))
  })
})
