import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SCOPE_LEVELS } from '@tajwal/contracts'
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

const REST_DAY_FLAT_TEMPLATE: TemplateRow = {
  id: 'TPL-REST-DAY-FLAT-2',
  kind: 'rest_day_multiplier',
  code: 'default',
  templateVersion: 2,
  implementationKey: 'RestDayMultiplierV2',
  parameterSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['enabled', 'variant', 'multiplier', 'flat_hourly'],
    properties: {
      enabled: { type: 'boolean', title: 'مفعّلة', default: true },
      variant: {
        type: 'string', title: 'طريقة التسعير', enum: ['multiplier', 'flat_per_hour'], default: 'multiplier',
      },
      multiplier: { type: 'string', title: 'المضاعف', pattern: '^\\d+(\\.\\d{1,4})?$', default: '1.5000' },
      flat_hourly: { type: 'string', title: 'الأجر الثابت بالساعة', pattern: '^\\d+(\\.\\d{1,4})?$', default: '1.0000' },
    },
  },
}

const ARRAY_KINDS = ['classification_source', 'ss_policy', 'leave_policy', 'income_tax'] as const
type ArrayKind = typeof ARRAY_KINDS[number]
const ARRAY_TEMPLATES: TemplateRow[] = [
  {
    id: 'TPL-ARRAY-classification_source', kind: 'classification_source', code: 'array-roundtrip', templateVersion: 3,
    implementationKey: 'ArrayRoundTripFixture',
    parameterSchema: { type: 'object', properties: {
      enabled: { type: 'boolean', title: 'التفعيل', default: true },
      checkout_bands: { type: 'array', title: 'شرائح وقت الانصراف', items: { type: 'object', required: ['at', 'ot_hours'], properties: { at: { type: 'string', title: 'وقت الانصراف' }, ot_hours: { type: 'string', title: 'ساعات الإضافي' } } } },
      night_bands: { type: 'array', title: 'شرائح الليل', items: { type: 'object', required: ['from', 'to', 'ot_hours'], properties: { from: { type: 'string', title: 'من' }, to: { type: 'string', title: 'إلى' }, ot_hours: { type: 'string', title: 'ساعات الإضافي' } } } },
      date_overrides: { type: 'array', title: 'استثناءات بالتاريخ', items: { type: 'object', required: ['date', 'hour_class'], properties: { date: { type: 'string', title: 'التاريخ' }, hour_class: { type: 'string', title: 'فئة الساعات', enum: ['overtime_holiday', 'overtime', 'regular'] } } } },
      weekday_as_holiday: { type: 'array', title: 'أيام الأسبوع المحسوبة عطلات', items: { type: 'integer', enum: [1, 2, 3, 4, 5, 6, 7] } },
    } },
  },
  {
    id: 'TPL-ARRAY-ss_policy', kind: 'ss_policy', code: 'array-roundtrip', templateVersion: 2,
    implementationKey: 'ArrayRoundTripFixture',
    parameterSchema: { type: 'object', properties: {
      enabled: { type: 'boolean', title: 'التفعيل', default: true },
      counted_entitled_states: { type: 'array', title: 'الأيام المستحقة التي تُحسب في الضمان', items: { type: 'string', enum: ['paid_leave', 'public_holiday'] } },
    } },
  },
  {
    id: 'TPL-ARRAY-leave_policy', kind: 'leave_policy', code: 'array-roundtrip', templateVersion: 2,
    implementationKey: 'ArrayRoundTripFixture',
    parameterSchema: { type: 'object', properties: {
      enabled: { type: 'boolean', title: 'التفعيل', default: true },
      annual_tiers: { type: 'array', title: 'شرائح السنة', items: { type: 'object', required: ['from_year', 'to_year', 'days'], properties: { from_year: { type: 'integer', title: 'من سنة' }, to_year: { type: ['integer', 'null'], title: 'إلى سنة' }, days: { type: 'integer', title: 'عدد الأيام' } } } },
      sick_tiers: { type: 'array', title: 'شرائح المرض', items: { type: 'object', required: ['sequence', 'from_day', 'to_day', 'pay_percentage', 'condition_kind', 'evidence_required'], properties: { sequence: { type: 'integer', title: 'الترتيب' }, from_day: { type: 'integer', title: 'من يوم' }, to_day: { type: ['integer', 'null'], title: 'إلى يوم' }, pay_percentage: { type: 'string', title: 'نسبة الدفع' }, condition_kind: { type: 'string', title: 'نوع الشرط' }, evidence_required: { type: 'boolean', title: 'يتطلب إثباتاً' } } } },
    } },
  },
  {
    id: 'TPL-ARRAY-income_tax', kind: 'income_tax', code: 'array-roundtrip', templateVersion: 2,
    implementationKey: 'ArrayRoundTripFixture',
    parameterSchema: { type: 'object', properties: {
      enabled: { type: 'boolean', title: 'التفعيل', default: true },
      brackets: { type: 'array', title: 'الشرائح', items: { type: 'object', required: ['up_to', 'rate'], properties: { up_to: { type: ['string', 'null'], title: 'حتى' }, rate: { type: 'string', title: 'المعدل' } } } },
    } },
  },
]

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

/**
 * RE-002 — `ot_rule` v2's `base_override`: `anyOf: [{type: 'string', pattern: …},
 * {type: 'null'}]`, `required` at the same time, `default: null`. This is the shape
 * `packages/contracts/src/rules/templates/ot_rule.ts`'s `templateMoney.nullable()`
 * compiles to — a nullable-but-required parameter whose OWN schema-valid default is
 * empty, not a value this file invents for the test.
 */
const OT_TEMPLATE_NULLABLE: TemplateRow = {
  id: 'TPL-OT-BASE-OVERRIDE-1',
  kind: 'ot_rule',
  code: 'default',
  templateVersion: 2,
  implementationKey: 'NotImplementedTemplate',
  parameterSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['enabled', 'base_override'],
    properties: {
      enabled: { type: 'boolean', title: 'مفعّلة', default: true },
      base_override: {
        title: 'القيمة البديلة',
        anyOf: [
          { type: 'string', pattern: '^-?\\d+(\\.\\d{1,4})?$' },
          { type: 'null' },
        ],
        default: null,
      },
    },
  },
}

const RULE_OT_NULL_OVERRIDE: RuleRow = {
  id: 'RUL-OT-NULLOVERRIDE',
  ruleSetId: 'RS-T16B-OT',
  kind: 'ot_rule',
  targeting: { all: [{ attr: 'site', op: 'eq', value: 'JPMC' }] },
  priority: 10,
  scopeLevel: SCOPE_LEVELS.site,
  templateId: OT_TEMPLATE_NULLABLE.id,
  // The seed's own deliberate, schema-valid value (RE-002's repro): no override,
  // computed from the rest — not a value this fixture invented to provoke the bug.
  parameters: { enabled: true, base_override: null },
}

/** A second, separate draft so this fixture's rule can never leak into the bands
 *  tests above by way of a shared `DRAFT.rules` array. */
const DRAFT_OT: RuleSetDetail = {
  ...DRAFT,
  id: 'RS-T16B-OT',
  rules: [RULE_OT_NULL_OVERRIDE],
}

let sent: Array<{ url: string; method: string; body: Record<string, unknown> }> = []
let fetchMock: ReturnType<typeof vi.fn>
let detailReply: RuleSetDetail = DRAFT
/** R2-007: a test that needs the server to REFUSE the save (a 422 the client-side
 *  validation would not itself have caught) overrides this before rendering. */
let saveReply: (() => Response) | null = null

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  sent = []
  saveReply = null
  detailReply = DRAFT
  fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    if (method !== 'GET') {
      const body = init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
      sent.push({ url, method, body })
      if (saveReply) return saveReply()
      const saved: RuleRow = {
        // Edit requests may omit `id` from the body; preserve the row selected by the
        // route so the next detail read exercises the saved parameters, not a new rule.
        id: typeof body.id === 'string' && body.id ? body.id : detailReply.rules[0]?.id ?? 'RUL-T16B-SAVED',
        ruleSetId: DRAFT.id,
        kind: body.kind as RuleRow['kind'],
        targeting: body.targeting as RuleRow['targeting'],
        priority: body.priority as number,
        scopeLevel: (body.scopeLevel ?? body.scope_level) as RuleRow['scopeLevel'],
        templateId: (body.templateId ?? body.template_id) as string,
        parameters: body.parameters as Record<string, unknown>,
        notes: body.notes as string | undefined,
      }
      if (detailReply.id === DRAFT.id) {
        const existingIndex = detailReply.rules.findIndex((rule) => rule.id === saved.id)
        const rules = [...detailReply.rules]
        if (existingIndex >= 0) rules[existingIndex] = saved
        else rules.push(saved)
        detailReply = { ...detailReply, rules }
      }
      return json(saved)
    }

    if (url.startsWith('/api/rule-templates')) {
      const query = new URL(url, 'http://tajwal.test').searchParams
      const kind = query.get('kind')
      const rows = [CLASSIFICATION_TEMPLATE, GENERIC_ARRAY_TEMPLATE, OT_TEMPLATE_NULLABLE, REST_DAY_FLAT_TEMPLATE, ...ARRAY_TEMPLATES]
        .filter((row) => !kind || row.kind === kind)
      return json({ rows, total_row_count: rows.length })
    }
    if (url === `/api/rule-sets/${DRAFT.id}` || url.startsWith(`/api/rule-sets/${DRAFT.id}?`)) {
      return json(detailReply)
    }
    if (url === `/api/rule-sets/${DRAFT_OT.id}` || url.startsWith(`/api/rule-sets/${DRAFT_OT.id}?`)) {
      return json(DRAFT_OT)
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

function renderEditorOn(search: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/admin/rule-editor${search}`]}>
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

    const weekdays = screen.getByLabelText('أيام العطلة الأسبوعية') as HTMLSelectElement
    expect(weekdays.tagName).toBe('SELECT')
    expect(weekdays.multiple).toBe(true)
    expect(Array.from(weekdays.options).map((option) => option.textContent)).toEqual([
      'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد',
    ])
    for (const option of Array.from(weekdays.options)) option.selected = ['5', '6'].includes(option.value)
    fireEvent.change(weekdays)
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
    expect(parameters.weekday_as_holiday).toEqual([5, 6])
  })

  it('shows the rest-day flat hourly mode and saves exactly one selected pricing mode', async () => {
    renderEditor()
    await selectTemplate('rest_day_multiplier', REST_DAY_FLAT_TEMPLATE.id)

    const variant = await screen.findByLabelText('طريقة التسعير') as HTMLSelectElement
    expect(variant.tagName).toBe('SELECT')
    expect(Array.from(variant.options).map((option) => option.textContent)).toEqual([
      'المضاعف', 'مبلغ ثابت لكل ساعة',
    ])
    change(variant, 'flat_per_hour')
    change(screen.getByLabelText('الأجر الثابت بالساعة'), '1.0000')
    addSiteTarget()
    clickButton(/^حفظ$/)

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]?.body.parameters).toMatchObject({
      enabled: true,
      variant: 'flat_per_hour',
      multiplier: '1.5000',
      flat_hourly: '1.0000',
    })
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

describe('A-10 array parameters round-trip through load, edit, save and reload', () => {
  const cases: Array<{ kind: ArrayKind; parameters: Record<string, unknown> }> = [
    {
      kind: 'classification_source',
      parameters: {
        enabled: true, source: 'calendar', standard_day_hours: null,
        checkout_bands: [{ at: '16:00', ot_hours: '1.0000' }],
        night_bands: [{ from: '22:00', to: '06:00', ot_hours: '2.0000' }],
        regular_hours: null, calendar_base: 'flat',
        date_overrides: [{ date: '2026-01-01', hour_class: 'overtime' }],
        partial_hour_unit: '0.1', time_parsing: 'hh:mm', weekday_as_holiday: [5],
      },
    },
    { kind: 'ss_policy', parameters: { enabled: true, counted_entitled_states: ['paid_leave'] } },
    {
      kind: 'leave_policy',
      parameters: {
        enabled: true,
        annual_tiers: [{ from_year: 1, to_year: 5, days: 14 }],
        sick_tiers: [{ sequence: 1, from_day: 1, to_day: 14, pay_percentage: '100.00', condition_kind: 'none', evidence_required: false }],
      },
    },
    { kind: 'income_tax', parameters: { enabled: true, brackets: [{ up_to: '1000.0000', rate: '0.0500' }] } },
  ]

  for (const { kind, parameters: initial } of cases) {
    it(`${kind}: preserves each array's JSON value after an edit and a fresh load`, async () => {
      const template = ARRAY_TEMPLATES.find((row) => row.kind === kind)!
      const ruleId = `RUL-ARRAY-${kind}`
      const initialRule: RuleRow = {
        id: ruleId, ruleSetId: DRAFT.id, kind,
        targeting: { all: [{ attr: 'site', op: 'eq', value: 'JPMC' }] },
        priority: 10, scopeLevel: SCOPE_LEVELS.site, templateId: template.id, parameters: initial,
      }
      detailReply = { ...DRAFT, rules: [initialRule] }
      renderEditorOn(`/admin/rule-editor?set=${DRAFT.id}&rule=${ruleId}`)

      let expected: Record<string, unknown>
      if (kind === 'classification_source') {
        const weekdays = await screen.findByLabelText('أيام الأسبوع المحسوبة عطلات') as HTMLSelectElement
        expect(weekdays.tagName).toBe('SELECT')
        expect(weekdays.multiple).toBe(true)
        expect(Array.from(weekdays.options).map((option) => option.textContent)).toEqual([
          'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد',
        ])
        for (const option of Array.from(weekdays.options)) option.selected = ['1', '6'].includes(option.value)
        fireEvent.change(weekdays)
        const checkout = await screen.findByRole('table', { name: 'شرائح وقت الانصراف' })
        change(within(checkout).getByLabelText('وقت الانصراف — الصف 1'), '15:30')
        const night = await screen.findByRole('table', { name: 'شرائح الليل' })
        change(within(night).getByLabelText('من — الصف 1'), '21:30')
        const overrides = await screen.findByRole('table', { name: 'استثناءات بالتاريخ' })
        change(within(overrides).getByLabelText('التاريخ — الصف 1'), '2026-02-01')
        expected = {
          checkout_bands: [{ at: '15:30', ot_hours: '1.0000' }],
          night_bands: [{ from: '21:30', to: '06:00', ot_hours: '2.0000' }],
          date_overrides: [{ date: '2026-02-01', hour_class: 'overtime' }],
          weekday_as_holiday: [1, 6],
        }
      } else if (kind === 'ss_policy') {
        const states = await screen.findByLabelText('الأيام المستحقة التي تُحسب في الضمان') as HTMLSelectElement
        expect(states.tagName).toBe('SELECT')
        expect(states.multiple).toBe(true)
        for (const option of Array.from(states.options)) option.selected = option.value === 'public_holiday'
        fireEvent.change(states)
        expected = { counted_entitled_states: ['public_holiday'] }
      } else if (kind === 'leave_policy') {
        const annual = await screen.findByRole('table', { name: 'شرائح السنة' })
        change(within(annual).getByLabelText('عدد الأيام — الصف 1'), '15')
        const sick = await screen.findByRole('table', { name: 'شرائح المرض' })
        change(within(sick).getByLabelText('نسبة الدفع — الصف 1'), '90.00')
        expected = {
          annual_tiers: [{ from_year: 1, to_year: 5, days: 15 }],
          sick_tiers: [{ sequence: 1, from_day: 1, to_day: 14, pay_percentage: '90.00', condition_kind: 'none', evidence_required: false }],
        }
      } else {
        const brackets = await screen.findByRole('table', { name: 'الشرائح' })
        change(within(brackets).getByLabelText('المعدل — الصف 1'), '0.0750')
        expected = { brackets: [{ up_to: '1000.0000', rate: '0.0750' }] }
      }

      clickButton(/^حفظ$/)
      await waitFor(() => expect(sent).toHaveLength(1))
      const saved = sent[0]?.body.parameters as Record<string, unknown>
      for (const [key, value] of Object.entries(expected)) expect(saved[key], key).toEqual(value)
      expect(detailReply.rules.find((rule) => rule.id === ruleId)?.parameters).toMatchObject(expected)

      cleanup()
      renderEditorOn(`/admin/rule-editor?set=${DRAFT.id}&rule=${ruleId}`)
      if (kind === 'classification_source') {
        const weekdays = await screen.findByLabelText('أيام الأسبوع المحسوبة عطلات') as HTMLSelectElement
        expect(Array.from(weekdays.selectedOptions).map((option) => option.value)).toEqual(['1', '6'])
        expect(within(await screen.findByRole('table', { name: 'شرائح وقت الانصراف' })).getByLabelText('وقت الانصراف — الصف 1')).toHaveProperty('value', '15:30')
        expect(within(await screen.findByRole('table', { name: 'شرائح الليل' })).getByLabelText('من — الصف 1')).toHaveProperty('value', '21:30')
        expect(within(await screen.findByRole('table', { name: 'استثناءات بالتاريخ' })).getByLabelText('التاريخ — الصف 1')).toHaveProperty('value', '2026-02-01')
      } else if (kind === 'ss_policy') {
        const states = await screen.findByLabelText('الأيام المستحقة التي تُحسب في الضمان') as HTMLSelectElement
        expect(Array.from(states.selectedOptions).map((option) => option.value)).toEqual(['public_holiday'])
      } else if (kind === 'leave_policy') {
        expect(within(await screen.findByRole('table', { name: 'شرائح السنة' })).getByLabelText('عدد الأيام — الصف 1')).toHaveProperty('value', '15')
        expect(within(await screen.findByRole('table', { name: 'شرائح المرض' })).getByLabelText('نسبة الدفع — الصف 1')).toHaveProperty('value', '90.00')
      } else {
        expect(within(await screen.findByRole('table', { name: 'الشرائح' })).getByLabelText('المعدل — الصف 1')).toHaveProperty('value', '0.0750')
      }
    })
  }
})

/* ── RE-002: a nullable-but-required parameter's own default must be savable ── */

describe('a nullable parameter (ot_rule.base_override) is savable at its own default', () => {
  it('loads the seeded null value with no validation error, and saves it back as null unchanged', async () => {
    renderEditorOn(`/admin/rule-editor?set=${DRAFT_OT.id}&rule=${RULE_OT_NULL_OVERRIDE.id}`)

    const override = (await screen.findByLabelText('القيمة البديلة')) as HTMLInputElement
    // The seed's own value — blank, because it is `null`, not because the field
    // failed to load.
    expect(override.value).toBe('')

    clickButton(/^حفظ$/)
    // Before RE-002's fix, `handleSubmit`'s own validation failed right here — React
    // Hook Form's `required` rule reads `null` (the field's own schema-valid default)
    // as missing — and the click above produced zero requests, `aria-invalid="true"`
    // on a field nobody touched.
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(override.getAttribute('aria-invalid')).not.toBe('true')
    const parameters = sent[0].body.parameters as Record<string, unknown>
    expect(parameters.base_override).toBeNull()
  })

  it('still enforces the pattern once a real value is typed', async () => {
    renderEditorOn(`/admin/rule-editor?set=${DRAFT_OT.id}&rule=${RULE_OT_NULL_OVERRIDE.id}`)

    const override = (await screen.findByLabelText('القيمة البديلة')) as HTMLInputElement
    change(override, 'not-a-number')
    clickButton(/^حفظ$/)

    // `nullable` only excuses EMPTY — it does not turn off the schema's own pattern
    // for a value that is actually present.
    await waitFor(() => expect(override.getAttribute('aria-invalid')).toBe('true'))
    expect(sent).toHaveLength(0)
  })

  it('sends the typed value, then null again once the box is cleared', async () => {
    renderEditorOn(`/admin/rule-editor?set=${DRAFT_OT.id}&rule=${RULE_OT_NULL_OVERRIDE.id}`)

    const override = (await screen.findByLabelText('القيمة البديلة')) as HTMLInputElement
    change(override, '2.5000')
    clickButton(/^حفظ$/)
    await waitFor(() => expect(sent).toHaveLength(1))
    expect((sent[0].body.parameters as Record<string, unknown>).base_override).toBe('2.5000')

    change(override, '')
    clickButton(/^حفظ$/)
    await waitFor(() => expect(sent).toHaveLength(2))
    expect((sent[1].body.parameters as Record<string, unknown>).base_override).toBeNull()
  })
})

/* ── R2-007 (rules-engine QA run 02): an array-row's own validation error is silent ── */

describe('R2-007 · an array-row cell that blocks the save shows the SAME inline error a scalar field would', () => {
  it('a client-side pattern violation on a band cell renders inline, aria-invalid, and in the parameter-error summary — never a silent no-op', async () => {
    renderEditor()
    await selectTemplate('classification_source', CLASSIFICATION_TEMPLATE.id)

    const checkout = await screen.findByRole('table', { name: 'شرائح وقت الانصراف' })
    const otHours = within(checkout).getByLabelText('الساعات الإضافية — الصف 1') as HTMLInputElement
    // `ot_hours`'s own pattern (`^\d+(\.\d{1,4})?$`) refuses free text — the SAME
    // `registerRulesFor` the scalar path already uses (R2-005's own file comment).
    change(otHours, 'abc')

    addSiteTarget()
    clickButton(/^حفظ$/)

    // The safety property already held (RE-005's own retest confirmed it): the save
    // must still be BLOCKED, client-side, before this fix and after.
    await waitFor(() => expect(otHours.getAttribute('aria-invalid')).toBe('true'))
    expect(sent, 'an invalid band cell must never reach the server').toHaveLength(0)

    // What R2-007 fixes: the row's OWN inline error, next to the cell — the same
    // treatment the scalar path already gives every other parameter on this screen.
    const describedBy = otHours.getAttribute('aria-describedby')
    expect(describedBy, 'the invalid cell names no element describing why it failed').toBeTruthy()
    const inlineMessage = document.getElementById(describedBy!)?.textContent ?? ''
    expect(inlineMessage.length, 'the cell points at an empty error element').toBeGreaterThan(0)
    expect(inlineMessage).toMatch(/صيغة غير صحيحة/)

    // AND the form-level summary («تعذّر الحفظ — راجع المعاملات المعلَّمة») — generic,
    // not income_tax-specific: this fixture's own `checkout_bands` is a completely
    // different kind/parameter, and the summary still names its row by the SAME
    // Arabic column label («الساعات الإضافية»), never the raw wire key `ot_hours`.
    expect(screen.getByText('تعذّر الحفظ — راجع المعاملات المعلَّمة')).toBeTruthy()
    const summaryItems = screen.getAllByText(/صيغة غير صحيحة/)
    expect(summaryItems.length, 'the message must appear both inline and in the summary').toBeGreaterThan(1)
    expect(screen.getByText(/الساعات الإضافية/, { selector: 'li' })).toBeTruthy()
  })

  it('a server 422 naming a NESTED array path (parameters.checkout_bands.0.ot_hours) renders at the SAME cell', async () => {
    renderEditor()
    await selectTemplate('classification_source', CLASSIFICATION_TEMPLATE.id)
    saveReply = () =>
      json(
        {
          code: 'ValidationFailed',
          message_ar: 'تعذّر حفظ القاعدة — راجع الحقول المعلّمة',
          message_en: 'the rule payload failed validation',
          details: {
            fields: [
              {
                // The EXACT dotted path `rule.service.ts`'s own recursive validator
                // builds for a nested array-item field — identical to the path
                // `register()` binds this cell under (`ParamsForm.tsx`'s own
                // `fieldPath`), so `setError(f.path, …)` (`A10RuleEditor.tsx`) lands
                // in the SAME React Hook Form slot this fix now reads for rendering.
                path: 'parameters.checkout_bands.0.ot_hours',
                code: 'out_of_range',
                message_ar: 'الساعات الإضافية يجب أن لا يتجاوز 10',
                message_en: 'ot_hours must not exceed 10',
              },
            ],
          },
          trace_id: '01TRACE0000000000000000011',
        },
        422,
      )

    const checkout = await screen.findByRole('table', { name: 'شرائح وقت الانصراف' })
    const otHours = within(checkout).getByLabelText('الساعات الإضافية — الصف 1') as HTMLInputElement
    // A value the CLIENT's own pattern accepts (it is a valid decimal string) — only
    // the server's own business bound refuses it, so this proves the 422 path alone,
    // never the client-side `registerRulesFor` check, drives the rendering.
    change(otHours, '99.0000')

    addSiteTarget()
    clickButton(/^حفظ$/)
    await waitFor(() => expect(sent).toHaveLength(1))

    await waitFor(() => expect(otHours.getAttribute('aria-invalid')).toBe('true'))
    const describedBy = otHours.getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    expect(document.getElementById(describedBy!)?.textContent).toBe('الساعات الإضافية يجب أن لا يتجاوز 10')
    // A plain-string query would only match the cell's own exact-text span — the
    // summary's `<li>` combines the label and the message in one text node — so a
    // regex (a substring test) is what proves BOTH places carry it.
    expect(screen.getAllByText(/الساعات الإضافية يجب أن لا يتجاوز 10/).length).toBeGreaterThan(1)
  })
})
