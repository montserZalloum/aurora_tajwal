import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuleSetDetail, RuleRow, TemplateRow } from '../../src/api/rules'
import { fieldLabel } from '../../src/pages/admin/rule-editor/paramSchema'
import { SCREENS } from '../../src/nav/screens'
import A10RuleEditor from '../../src/pages/admin/A10RuleEditor'

/**
 * A-10's schema-driven bands table (phase-7 spec.md:436-437; R-36, R-37).
 * The template rows are typed as the app's API contract so schema shape and save
 * payload are checked together; one non-classification kind pins schema-only choice.
 */

const A10 = SCREENS.find((entry) => entry.id === 'A-10')!

const CLASSIFICATION_TEMPLATE: TemplateRow = {
  id: 'TPL-CLASSIFICATION-BANDS-3',
  kind: 'classification_source',
  code: 'classification-source',
  templateVersion: 3,
  implementationKey: 'ClassificationSourceV1',
  parameterSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['enabled', 'source', 'checkout_bands', 'night_bands', 'date_overrides'],
    properties: {
      enabled: { type: 'boolean', title: 'مفعّلة', default: true },
      source: { type: 'string', title: 'مصدر التصنيف', default: 'checkout_threshold' },
      checkout_bands: {
        type: 'array',
        title: 'شرائح وقت الانصراف',
        default: [
          { at: '16:00', ot_hours: '1.2500' },
          { at: '18:00', ot_hours: '2.0000' },
        ],
        items: {
          type: 'object',
          required: ['at', 'ot_hours'],
          properties: {
            at: { type: 'string', title: 'وقت الانصراف', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' },
            ot_hours: { type: 'string', title: 'الساعات الإضافية', pattern: '^\\d+(\\.\\d{1,4})?$' },
          },
        },
      },
      night_bands: {
        type: 'array',
        title: 'شرائح الليل',
        default: [{ from: '22:00', to: '06:00', ot_hours: '3.0000' }],
        items: {
          type: 'object',
          required: ['from', 'to', 'ot_hours'],
          properties: {
            from: { type: 'string', title: 'وقت البداية' },
            to: { type: 'string', title: 'وقت النهاية' },
            ot_hours: { type: 'string', title: 'الساعات الإضافية', pattern: '^\\d+(\\.\\d{1,4})?$' },
          },
        },
      },
      date_overrides: {
        type: 'array',
        title: 'استثناءات التواريخ',
        default: [{ date: '2026-01-01', hour_class: 'overtime_holiday' }],
        items: {
          type: 'object',
          required: ['date', 'hour_class'],
          properties: {
            date: { type: 'string', title: 'التاريخ', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            hour_class: { type: 'string', title: 'تصنيف الساعات' },
          },
        },
      },
      weekday_as_holiday: {
        type: 'array',
        title: 'أيام العطلة الأسبوعية',
        default: [5],
        items: { type: 'integer' },
      },
    },
  },
}

const GENERIC_ARRAY_TEMPLATE: TemplateRow = {
  id: 'TPL-PH-MULTIPLIER-ROWS-1',
  kind: 'ph_multiplier',
  code: 'generic-rows',
  templateVersion: 1,
  implementationKey: 'NotImplementedTemplate',
  parameterSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      entries: {
        type: 'array',
        title: 'بنود مخصّصة',
        default: [{ description: 'بند أول' }],
        items: {
          type: 'object',
          properties: { description: { type: 'string', title: 'الوصف' } },
        },
      },
    },
  },
}

const DRAFT: RuleSetDetail = {
  id: 'RS-T16B',
  legalEntityId: 'LE-TAJWAL',
  name: 'قواعد تجريبية',
  kind: 'system',
  status: 'draft',
  version: 3,
  versionHash: null,
  effectiveFrom: null,
  forkedFromId: null,
  supersededBy: null,
  createdBy: 'seed',
  activatedBy: null,
  dryRunReportId: null,
  completenessReportId: null,
  rules: [],
}

let sent: Array<{ url: string; method: string; body: Record<string, unknown> }> = []
let fetchMock: ReturnType<typeof vi.fn>

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  sent = []
  fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    if (method !== 'GET') {
      const body = init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
      sent.push({ url, method, body })
      const saved: RuleRow = {
        id: 'RUL-T16B-SAVED',
        ruleSetId: DRAFT.id,
        kind: body.kind as RuleRow['kind'],
        targeting: body.targeting as RuleRow['targeting'],
        priority: body.priority as number,
        scopeLevel: body.scopeLevel as RuleRow['scopeLevel'],
        templateId: body.templateId as string,
        parameters: body.parameters as Record<string, unknown>,
        notes: body.notes as string | undefined,
      }
      return json(saved)
    }

    if (url.startsWith('/api/rule-templates')) {
      const query = new URL(url, 'http://tajwal.test').searchParams
      const kind = query.get('kind')
      const rows = [CLASSIFICATION_TEMPLATE, GENERIC_ARRAY_TEMPLATE].filter((row) => !kind || row.kind === kind)
      return json({ rows, total_row_count: rows.length })
    }
    if (url === `/api/rule-sets/${DRAFT.id}` || url.startsWith(`/api/rule-sets/${DRAFT.id}?`)) {
      return json(DRAFT)
    }
    return json({ code: 'NotFound', message_ar: 'المورد غير موجود', message_en: 'not found' }, 404)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function renderEditor() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/admin/rule-editor?set=${DRAFT.id}`]}>
        <A10RuleEditor screen={A10} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const change = (element: Element, value: string) => fireEvent.change(element, { target: { value } })
const clickButton = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))

async function selectTemplate(kind: string, templateId: string) {
  change(await screen.findByLabelText('نوع القاعدة'), kind)
  const select = await screen.findByLabelText('قالب الاحتساب')
  await waitFor(() => expect(Array.from((select as HTMLSelectElement).options).map((option) => option.value)).toContain(templateId))
  change(select, templateId)
}

function addSiteTarget() {
  clickButton(/إضافة شرط/)
  change(screen.getByLabelText('الخاصية'), 'site')
  change(screen.getByLabelText('العملية'), 'eq')
  change(screen.getByLabelText('القيمة'), 'JPMC')
}

describe('A-10 edits schema-declared object arrays as tables', () => {
  it('adds, removes and edits band rows while saving decimal strings in row order', async () => {
    renderEditor()
    await selectTemplate('classification_source', CLASSIFICATION_TEMPLATE.id)

    const checkout = await screen.findByRole('table', { name: 'شرائح وقت الانصراف' })
    const night = screen.getByRole('table', { name: 'شرائح الليل' })
    const overrides = screen.getByRole('table', { name: 'استثناءات التواريخ' })
    const rawKeys = ['ot_hours', 'at', 'from', 'to', 'date', 'hour_class', 'checkout_bands', 'night_bands', 'date_overrides']
    const labels = Array.from(document.querySelectorAll('th, .lbl, [aria-label], option'))
    expect(rawKeys.some((key) => labels.some((element) =>
      element.textContent?.trim() === key || element.getAttribute('aria-label') === key,
    ))).toBe(false)
    expect(within(checkout).getByLabelText('وقت الانصراف — الصف 1')).toBeTruthy()
    expect(within(night).getByLabelText('وقت البداية — الصف 1')).toBeTruthy()
    expect(within(night).getByLabelText('وقت النهاية — الصف 1')).toBeTruthy()
    expect(within(overrides).getByLabelText('التاريخ — الصف 1')).toBeTruthy()

    const firstOt = within(checkout).getByLabelText('الساعات الإضافية — الصف 1') as HTMLInputElement
    change(within(checkout).getByLabelText('وقت الانصراف — الصف 1'), '15:30')
    change(firstOt, '2.7500')
    expect(firstOt.value).toBe('2.7500')

    // Removing the second row and appending another must leave the first row first.
    fireEvent.click(within(checkout).getByRole('button', { name: 'حذف الصف 2' }))
    expect(within(checkout).queryByLabelText('وقت الانصراف — الصف 2')).toBeNull()
    fireEvent.click(within(checkout).getByRole('button', { name: 'إضافة صف' }))
    change(within(checkout).getByLabelText('وقت الانصراف — الصف 2'), '19:00')
    change(within(checkout).getByLabelText('الساعات الإضافية — الصف 2'), '4.0000')

    change(within(night).getByLabelText('وقت البداية — الصف 1'), '21:30')
    change(within(night).getByLabelText('الساعات الإضافية — الصف 1'), '3.5000')
    change(within(overrides).getByLabelText('التاريخ — الصف 1'), '2026-02-01')
    change(within(overrides).getByLabelText('تصنيف الساعات — الصف 1'), 'overtime')

    const weekdays = screen.getByLabelText('أيام العطلة الأسبوعية')
    expect(weekdays.tagName).toBe('INPUT')
    expect(screen.queryByRole('table', { name: 'أيام العطلة الأسبوعية' })).toBeNull()

    addSiteTarget()
    clickButton(/^حفظ$/)
    await waitFor(() => expect(sent).toHaveLength(1))

    const save = sent[0]
    expect(save.method).toBe('POST')
    expect(save.url).toBe(`/api/rule-sets/${DRAFT.id}/rules`)
    const parameters = save.body.parameters as Record<string, unknown>
    const checkoutBands = parameters.checkout_bands as Array<Record<string, unknown>>
    expect(checkoutBands).toEqual([
      { at: '15:30', ot_hours: '2.7500' },
      { at: '19:00', ot_hours: '4.0000' },
    ])
    expect(typeof checkoutBands[0]?.ot_hours).toBe('string')
    expect(parameters.night_bands).toEqual([{ from: '21:30', to: '06:00', ot_hours: '3.5000' }])
    expect(parameters.date_overrides).toEqual([{ date: '2026-02-01', hour_class: 'overtime' }])
  })

  it('chooses the table from the schema shape under a different rule kind too', async () => {
    renderEditor()
    await selectTemplate('ph_multiplier', GENERIC_ARRAY_TEMPLATE.id)

    const entries = await screen.findByRole('table', { name: 'بنود مخصّصة' })
    expect(within(entries).getByLabelText('الوصف — الصف 1')).toBeTruthy()
    expect(within(entries).getByRole('button', { name: 'إضافة صف' })).toBeTruthy()
  })

  it('uses Arabic contract labels for every classification_source parameter key', () => {
    const labels = {
      enabled: 'التفعيل',
      source: 'المصدر',
      standard_day_hours: 'ساعات اليوم القياسي',
      checkout_bands: 'شرائح وقت الانصراف',
      night_bands: 'شرائح الليل',
      regular_hours: 'ساعات الدوام المنتظم',
      calendar_base: 'أساس التقويم',
      date_overrides: 'استثناءات بالتاريخ',
      partial_hour_unit: 'وحدة الساعة الجزئية',
      time_parsing: 'طريقة قراءة الوقت',
      weekday_as_holiday: 'أيام الأسبوع المحسوبة عطلات',
    }
    for (const [key, label] of Object.entries(labels)) {
      expect(fieldLabel(key, { type: 'string' })).toBe(label)
    }
  })
})
