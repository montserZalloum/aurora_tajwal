import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import A16 from '../../src/pages/admin/A16Tags'
import { SCREENS } from '../../src/nav/screens'

/**
 * A-16 — the tag catalogue and its dated membership, wired to the API (spec §5).
 *
 * Automates the client half of gate.md §3 check 7: *create a tag with
 * `applies_to = [contract]`; add a membership with a reason; it appears in the audit
 * endpoint.* The audit half is server-side and belongs to
 * `api/test/gates/p0/audit-spine.spec.ts`; what is proved here is that the browser
 * actually sends `['contract']` and actually sends the reason, because an audit
 * event can only record what arrived.
 *
 * Why the contract case is the one the gate names. Third meeting §5.4: a person with
 * two concurrent contracts can be tagged differently on each — one contract eligible
 * for overtime, the other not. Fold `contract` into «موظف» and the tag becomes a
 * property of the human being, at which point overtime authorisation on one job
 * silently authorises the other. `tag.applies_to` is a closed set of four
 * (migration 0006) and `contract` is first-class in it; this file is where the
 * screen is held to that.
 *
 * Why membership is asked for AS OF a date. `tag_membership` carries
 * `valid_from`/`valid_to` and an exclusion constraint over the range, so "who has
 * this tag" has no answer without a date. A payroll accountant recomputing May in
 * September needs May's membership, not today's; a screen that answers with today's
 * list is confidently wrong in a way nobody can see.
 *
 * Written red in P0-T17-tests; made green by P0-T17.
 *
 * Two notes on method:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not intercepted with msw. tasks.md
 *   suggests msw; msw is not installed, and `app/test/api-client.spec.ts` and
 *   `auth-boundary.spec.tsx` already establish a fetch-stub pattern in this
 *   directory. One convention beats two. Each stubbed reply is built INSIDE the mock
 *   implementation so every call gets a fresh `Response` — a body stream can only be
 *   consumed once (`api-client.spec.ts`'s factory note).
 *
 *   The prototype has no membership form at all: its «إسناد جماعي» modal picks rows
 *   out of the `EMPLOYEES` fixture, and phase 0 has no person or contract table for
 *   that picker to read. So the membership form is new surface, and these accessible
 *   names are part of this spec: «كما في تاريخ» (the as-of control), «إضافة عضوية»
 *   (opens the form), «المرجع» (the subject reference, typed by hand until phase 1
 *   brings a picker), «من تاريخ» (valid from), «السبب» (the reason), «حفظ العضوية»
 *   (submits) and «إنهاء» (ends one). Everything else is queried by text a user
 *   would look for.
 */

const SCREEN = SCREENS.find((s) => s.id === 'A-16')!

// ---------------------------------------------------------------- fixtures
//
// `GET /tags` comes straight out of SQL, so its rows are snake_case and
// `applies_to` is a TEXT[] — an array, not a word (`tag.controller.ts`,
// migration 0006). The seeded catalogue is the prototype's own `TAGS` list, so the
// fixture deliberately differs from it in both directions: it adds «معتمد للسفر»,
// which the prototype has never heard of, and drops «حشد موسمي», which it has. A
// screen still reading the module-level array cannot satisfy both.

const TAG_ROWS = [
  {
    id: 'TAG-01JSEED000000000000001',
    code: 'TAG-01',
    name_ar: 'دائم',
    description: 'الكادر الثابت — يدخل في احتساب نهاية الخدمة',
    applies_to: ['person'],
    created_at: '2026-01-04T07:00:00.000Z',
    retired_at: null,
  },
  {
    id: 'TAG-01JSEED000000000000005',
    code: 'TAG-05',
    name_ar: 'مؤهل للإضافي',
    description: 'شرط في الطبقة 1 لاستهداف قواعد الإضافي',
    applies_to: ['contract'],
    created_at: '2026-01-04T07:00:04.000Z',
    retired_at: null,
  },
  {
    id: 'TAG-01JSEED000000000000009',
    code: 'TAG-09',
    name_ar: 'معتمد للسفر',
    description: 'مصرَّح له بالانتقال بين المواقع ضمن نفس الشهر — يخص العقد لا الشخص',
    applies_to: ['contract'],
    created_at: '2026-02-11T09:30:00.000Z',
    retired_at: null,
  },
]

const OT_TAG = TAG_ROWS[1]!

/** What `POST /tags` hands back — the row as the server stored it, `applies_to`
 *  still an array, `code` assigned server-side. */
const CREATED_TAG = {
  id: 'TAG-01JNEW00000000000000001',
  code: 'TAG-09B',
  name_ar: 'مناوب حرج',
  description: 'عقد يغطي وردية حرجة — يُستهدف بقاعدة إضافي خاصة',
  applies_to: ['contract'],
  created_at: '2026-09-02T09:40:00.000Z',
  retired_at: null,
}

/**
 * `tag_membership` rows (migration 0006). `subject_ref` is the contract, not the
 * person: that distinction IS third meeting §5.4. `reason` is free text — the
 * `reason_code` catalogue governs corrections and settlements, not tagging.
 */
const OT_MEMBERS_TODAY = [
  {
    id: 'TM-01JMEMBER0000000000001',
    tag_id: OT_TAG.id,
    subject_kind: 'contract',
    subject_ref: 'EC-2071',
    valid_from: '2026-07-01',
    valid_to: null,
    granted_by: '01USER0000000000000000001',
    reason: 'العقد الثاني يغطي وردية ليلية مؤهلة للإضافي',
  },
]

const OT_MEMBERS_IN_MAY = [
  {
    id: 'TM-01JMEMBER0000000000000',
    tag_id: OT_TAG.id,
    subject_kind: 'contract',
    subject_ref: 'EC-1042',
    valid_from: '2026-01-01',
    valid_to: '2026-06-30',
    granted_by: '01USER0000000000000000001',
    reason: 'عقد الربع الأول',
  },
]

const PERMANENT_MEMBERS = [
  {
    id: 'TM-01JMEMBER0000000000009',
    tag_id: TAG_ROWS[0]!.id,
    subject_kind: 'person',
    subject_ref: 'P-104',
    valid_from: '2024-03-01',
    valid_to: null,
    granted_by: '01USER0000000000000000001',
    reason: 'تثبيت على الكادر',
  },
]

// ------------------------------------------------------------------ harness

type Recorded = {
  method: string
  path: string
  query: URLSearchParams
  body: Record<string, unknown> | undefined
  headers: Headers
}

let requests: Recorded[] = []

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const list = (rows: unknown[]) => ({ rows, total_row_count: rows.length, totals: {} })

/** The operator's own calendar date. "Today" for a Jordanian payroll office is the
 *  day on the wall, not the day in UTC — at 02:00 in Amman the two disagree, and it
 *  is the wall that decides which memberships are current. */
function isoToday(): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/**
 * Installs the fetch stub. `reply` returns the answer for one request, or
 * `undefined` for a route the test never set up — which comes back as a 501 naming
 * the route rather than as `undefined` unwrapping three components deep, so a screen
 * that reaches for an endpoint nobody planned says so out loud.
 */
function stubApi(reply: (req: Recorded) => { status?: number; body: unknown } | undefined) {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://tajwal.test')
      const recorded: Recorded = {
        method: (init.method ?? 'GET').toUpperCase(),
        path: url.pathname,
        query: url.searchParams,
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
        headers: new Headers(init.headers as HeadersInit | undefined),
      }
      requests.push(recorded)
      const answer = reply(recorded)
      if (!answer) {
        return Promise.resolve(
          json(
            {
              code: 'RouteNotStubbed',
              message_ar: 'مسار لم يُهيَّأ في الاختبار',
              message_en: `${recorded.method} ${recorded.path}`,
            },
            501,
          ),
        )
      }
      return Promise.resolve(json(answer.body, answer.status ?? 200))
    }),
  )
}

const MEMBERS_PATH = /^\/api\/tags\/([^/]+)\/members$/

/** The catalogue and its memberships answering happily — the baseline most tests
 *  start from. Membership answers depend on BOTH the tag and the as-of date, which
 *  is the whole point of the endpoint. */
function stubHappyPath(
  overrides: (req: Recorded) => { status?: number; body: unknown } | undefined = () => undefined,
) {
  const created: unknown[] = []
  stubApi((req) => {
    const override = overrides(req)
    if (override) return override

    if (req.method === 'GET' && req.path === '/api/tags') {
      return { body: list([...TAG_ROWS, ...created]) }
    }
    if (req.method === 'POST' && req.path === '/api/tags') {
      const row = {
        ...CREATED_TAG,
        name_ar: String(req.body?.['name_ar'] ?? CREATED_TAG.name_ar),
        applies_to: (req.body?.['applies_to'] as string[] | undefined) ?? CREATED_TAG.applies_to,
      }
      created.push(row)
      return { body: row }
    }

    const members = MEMBERS_PATH.exec(req.path)
    if (members && req.method === 'GET') {
      const tagId = members[1]
      const asOf = req.query.get('as_of')
      if (tagId === OT_TAG.id) {
        return { body: list(asOf && asOf < '2026-07-01' ? OT_MEMBERS_IN_MAY : OT_MEMBERS_TODAY) }
      }
      if (tagId === TAG_ROWS[0]!.id) return { body: list(PERMANENT_MEMBERS) }
      return { body: list([]) }
    }
    if (members && req.method === 'POST') {
      return { body: { ...OT_MEMBERS_TODAY[0]!, id: 'TM-01JMEMBERNEW0000000001', ...req.body } }
    }
    // Ending a membership is a write against the membership row itself, whatever
    // verb the wiring picks — anything but DELETE (INV-10), asserted below.
    if (/^\/api\/tags\/[^/]+\/members\/[^/]+/.test(req.path)) {
      return { body: { ...OT_MEMBERS_TODAY[0]!, ...req.body } }
    }
    return undefined
  })
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[SCREEN.path]}>
        <A16 screen={SCREEN} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const requestsMatching = (method: string, path: RegExp) =>
  requests.filter((r) => r.method === method && path.test(r.path))

/** Selects the overtime tag in the catalogue and waits for its membership to load. */
async function selectOvertimeTag() {
  renderScreen()
  fireEvent.click(await screen.findByText(OT_TAG.name_ar))
  await waitFor(() =>
    expect(
      requestsMatching('GET', MEMBERS_PATH).some((r) => r.path.includes(OT_TAG.id)),
      'selecting a tag never asked the server who is in it',
    ).toBe(true),
  )
}

beforeEach(() => {
  requests = []
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// ------------------------------------------------------------------- specs

describe('A-16 loads its catalogue from the API', () => {
  it('renders the tags the server sent, including one the prototype never had', async () => {
    stubHappyPath()
    renderScreen()

    expect(await screen.findByText('معتمد للسفر')).toBeTruthy()
    expect(await screen.findByText('مؤهل للإضافي')).toBeTruthy()
    // «حشد موسمي» is in the prototype's `TAGS` and not in the server's answer. Still
    // showing it means the targeting vocabulary an admin reads here is not the
    // vocabulary the rules engine resolves against, and a rule targeting a tag that
    // does not exist matches nobody, quietly.
    expect(screen.queryByText('حشد موسمي')).toBeNull()

    expect(requestsMatching('GET', /^\/api\/tags$/).length).toBeGreaterThan(0)
  })

  it('shows the tag code the server assigned, because a name is not an identity', async () => {
    stubHappyPath()
    renderScreen()

    // Rules target tags; tags get renamed. `code` is what survives a rename, and an
    // admin about to retire a tag needs to see which one the rules actually name.
    expect(await screen.findByText('TAG-05')).toBeTruthy()
  })

  it('says what each tag applies to, contract included', async () => {
    stubHappyPath()
    renderScreen()

    // Read off the server-only tag's own row, not off the page as a whole: the
    // prototype already draws «عقد» badges for its own two contract tags, and a
    // page-wide search would pass against exactly the fake data this is meant to
    // catch.
    const cell = await screen.findByText('معتمد للسفر')
    const row = cell.closest('tr')
    expect(row, 'the catalogue is still a DataTable row per tag').toBeTruthy()
    // `applies_to: ['contract']` has to reach the eye as «عقد» and not be flattened
    // into «موظف» — third meeting §5.4 is precisely that a person's two contracts
    // are two different targets.
    expect(within(row!).getByText('عقد')).toBeTruthy()
  })
})

describe('creating a tag that applies to a contract', () => {
  it('sends applies_to as an array and round-trips the value', async () => {
    stubHappyPath()
    renderScreen()
    await screen.findByText('معتمد للسفر')

    fireEvent.click(screen.getByRole('button', { name: /تاغ جديد/ }))
    fireEvent.change(await screen.findByLabelText(/اسم التاغ/), { target: { value: 'مناوب حرج' } })

    // The option is chosen by the Arabic label a user reads; its underlying value is
    // whatever the wiring uses on the wire, and the assertion below is that the wire
    // value is the schema's `contract`, not the label.
    const appliesTo = screen.getByLabelText(/ينطبق على/) as HTMLSelectElement
    const contractOption = within(appliesTo).getByRole('option', { name: 'عقد' }) as HTMLOptionElement
    fireEvent.change(appliesTo, { target: { value: contractOption.value } })

    fireEvent.click(screen.getByRole('button', { name: /إنشاء التاغ/ }))

    await waitFor(() =>
      expect(
        requestsMatching('POST', /^\/api\/tags$/).length,
        'creating a tag never reached POST /api/tags',
      ).toBe(1),
    )
    const posted = requestsMatching('POST', /^\/api\/tags$/)[0]!
    expect(posted.body?.['name_ar']).toBe('مناوب حرج')
    // An array, and the closed-set token — `tag_applies_to_is_closed` rejects «عقد»
    // outright, so a screen that posts the Arabic label fails at the database with
    // a constraint error the user cannot act on.
    expect(posted.body?.['applies_to']).toEqual(['contract'])
    expect(posted.headers.get('Idempotency-Key')).toBeTruthy()

    // Round trip: the catalogue re-read from the server still calls it a contract
    // tag. A value that survives the POST and dies on the way back is the same bug
    // seen from the other side.
    expect(await screen.findByText('مناوب حرج')).toBeTruthy()
    await waitFor(() =>
      expect(
        requestsMatching('GET', /^\/api\/tags$/).length,
        'the catalogue was not re-read from the server after the write',
      ).toBeGreaterThan(1),
    )
  })

  it('keeps the catalogue unchanged when the server refuses the tag', async () => {
    stubHappyPath((req) =>
      req.method === 'POST' && req.path === '/api/tags'
        ? {
            status: 422,
            body: {
              code: 'ValidationError',
              message_ar: 'رمز التاغ مستخدم مسبقاً',
              message_en: 'tag code already exists',
              details: { field: 'code' },
              trace_id: '01TRACE0000000000000000021',
            },
          }
        : undefined,
    )
    renderScreen()
    await screen.findByText('معتمد للسفر')

    fireEvent.click(screen.getByRole('button', { name: /تاغ جديد/ }))
    fireEvent.change(await screen.findByLabelText(/اسم التاغ/), { target: { value: 'مناوب حرج' } })
    fireEvent.click(screen.getByRole('button', { name: /إنشاء التاغ/ }))

    // A tag that exists only in the browser can be selected, targeted by a rule
    // drafted in A-10, and then not exist — the rule saves against nothing.
    expect(await screen.findByText(/رمز التاغ مستخدم مسبقاً/)).toBeTruthy()
    expect(screen.queryByText('مناوب حرج')).toBeNull()
  })
})

describe('membership is answered as of a date', () => {
  it('asks for todays membership on first load', async () => {
    stubHappyPath()
    renderScreen()

    await waitFor(() =>
      expect(
        requestsMatching('GET', MEMBERS_PATH).length,
        'A-16 never asked GET /api/tags/{id}/members',
      ).toBeGreaterThan(0),
    )
    const first = requestsMatching('GET', MEMBERS_PATH)[0]!
    // spec §5: "membership list as-of today". Without `as_of` the server has to
    // guess, and a screen that never sends one can never show May.
    expect(first.query.get('as_of')).toBe(isoToday())
  })

  it('re-asks as of the date the operator picks, and shows that days answer', async () => {
    stubHappyPath()
    await selectOvertimeTag()
    expect(await screen.findByText('عقد بلا اسم متاح')).toBeTruthy()
    expect(screen.queryByText('EC-2071'), 'the contract id leaked into the membership table').toBeNull()

    fireEvent.change(screen.getByLabelText(/كما في تاريخ/), { target: { value: '2026-05-31' } })

    // Recomputing a closed month is the reason this control exists (AD-2). The
    // contract that held the overtime tag in May is not the one that holds it today,
    // and paying May against today's membership pays the wrong contract.
    await waitFor(() =>
      expect(
        requestsMatching('GET', MEMBERS_PATH).some((r) => r.query.get('as_of') === '2026-05-31'),
        'changing the as-of date did not re-ask the server',
      ).toBe(true),
    )
    expect(await screen.findByText('عقد بلا اسم متاح')).toBeTruthy()
    expect(screen.queryByText('EC-1042'), 'the contract id leaked into the membership table').toBeNull()
    expect(screen.queryByText('EC-2071')).toBeNull()
  })

  it('asks for the tag the operator selected, by its id', async () => {
    stubHappyPath()
    await selectOvertimeTag()

    const forOtTag = requestsMatching('GET', MEMBERS_PATH).filter((r) => r.path.includes(OT_TAG.id))
    expect(forOtTag.length).toBeGreaterThan(0)
    // The member of a contract tag is a contract. Showing a person here would answer
    // a different question than the one asked.
    const member = await screen.findByText('عقد بلا اسم متاح')
    expect(within(member.closest('tr')!).getByText('عقد')).toBeTruthy()
    expect(screen.queryByText('EC-2071')).toBeNull()
  })

  it('reads members from the server rather than filtering the seed fixture', async () => {
    stubHappyPath()
    renderScreen()

    // `P-104` is a server-side subject reference; the prototype's member list is
    // `EMPLOYEES` filtered on an in-memory `tags` array, and there is no person table
    // in phase 0 for it to be right about.
    expect(await screen.findByText('P-104')).toBeTruthy()
  })
})

describe('adding a membership needs a reason', () => {
  async function openAddMembership() {
    await selectOvertimeTag()
    fireEvent.click(screen.getByRole('button', { name: /إضافة عضوية/ }))
    return {
      subject: await screen.findByLabelText(/المرجع/),
      reason: screen.getByLabelText(/السبب/),
      submit: screen.getByRole('button', { name: /حفظ العضوية/ }) as HTMLButtonElement,
    }
  }

  it('will not submit while the reason is empty', async () => {
    stubHappyPath()
    const form = await openAddMembership()

    fireEvent.change(form.subject, { target: { value: 'EC-3310' } })
    // Stated on the surface before the attempt, DS-59's principle: a disabled submit
    // that says what is missing, not a 422 toast after the fact.
    expect(form.submit.disabled, 'a membership without a reason is unanswerable later').toBe(true)

    fireEvent.click(form.submit)
    await waitFor(() => expect(requestsMatching('POST', MEMBERS_PATH).length).toBe(0))
  })

  it('sends the reason, the contract and the start date the operator entered', async () => {
    stubHappyPath()
    const form = await openAddMembership()

    fireEvent.change(form.subject, { target: { value: 'EC-3310' } })
    fireEvent.change(screen.getByLabelText(/من تاريخ/), { target: { value: '2026-09-01' } })
    fireEvent.change(form.reason, { target: { value: 'تفويض إضافي على العقد الثاني — طلب مدير الموقع' } })
    expect(form.submit.disabled).toBe(false)
    fireEvent.click(form.submit)

    await waitFor(() =>
      expect(
        requestsMatching('POST', MEMBERS_PATH).length,
        'adding a membership never reached POST /api/tags/{id}/members',
      ).toBe(1),
    )
    const posted = requestsMatching('POST', MEMBERS_PATH)[0]!
    expect(posted.path).toBe(`/api/tags/${OT_TAG.id}/members`)
    expect(posted.body?.['subject_ref']).toBe('EC-3310')
    // The subject kind follows the tag: this tag applies to contracts, so tagging a
    // person through it would be tagging the wrong thing (third meeting §5.4).
    expect(posted.body?.['subject_kind']).toBe('contract')
    expect(posted.body?.['valid_from']).toBe('2026-09-01')
    // gate.md §3.7 ends at the audit endpoint, and an audit event can only record
    // what arrived. The reason is the answer to "why does this contract get overtime"
    // asked a year later by someone who was not in the room.
    expect(posted.body?.['reason']).toBe('تفويض إضافي على العقد الثاني — طلب مدير الموقع')
    expect(posted.headers.get('Idempotency-Key')).toBeTruthy()
  })

  it('shows the new member once the server has it', async () => {
    stubHappyPath()
    const form = await openAddMembership()

    fireEvent.change(form.subject, { target: { value: 'EC-3310' } })
    fireEvent.change(form.reason, { target: { value: 'تفويض إضافي على العقد الثاني' } })
    fireEvent.click(form.submit)

    // Re-read, not appended locally: `tag_membership` has an exclusion constraint
    // over overlapping ranges, so the server may have adjusted or refused a range
    // the browser thought it was adding.
    await waitFor(() =>
      expect(
        requestsMatching('GET', MEMBERS_PATH).length,
        'the membership list was not re-read after the write',
      ).toBeGreaterThan(1),
    )
  })
})

describe('removing a membership ends it', () => {
  it('closes the interval with a reason instead of deleting the row', async () => {
    stubHappyPath()
    await selectOvertimeTag()
    const member = await screen.findByText('عقد بلا اسم متاح')
    expect(screen.queryByText('EC-2071')).toBeNull()

    // Scoped to that member's own row: with several members on screen, an unscoped
    // query would end whichever one the list happened to draw first.
    fireEvent.click(within(member.closest('tr')!).getByRole('button', { name: /إنهاء/ }))
    fireEvent.change(await screen.findByLabelText(/السبب/), {
      target: { value: 'انتهاء العقد الثاني' },
    })
    fireEvent.click(screen.getByRole('button', { name: /حفظ العضوية/ }))

    await waitFor(() =>
      expect(
        requests.some((r) => r.body?.['valid_to'] !== undefined && r.body?.['reason'] !== undefined),
        'ending a membership must send a valid_to and a reason',
      ).toBe(true),
    )
    // INV-10 seen from the browser. The application role cannot DELETE, and it
    // should not want to: a membership that was true until yesterday is what makes
    // last month recomputable. Removal is `valid_to`, never a deletion.
    expect(requests.every((r) => r.method !== 'DELETE')).toBe(true)
  })
})

describe('the prototype dataset is gone, not commented out', () => {
  it('imports no seed data into A-16', () => {
    // CONVENTIONS §6: a wired screen deletes its fake-data fallback. `EMPLOYEES` in
    // particular has to go — phase 0 has no person or contract table, so a member
    // list assembled from it is prototype fiction sitting beside a live catalogue.
    // jsdom replaces the global `URL`, and `fileURLToPath` refuses the object that
    // one produces — hence the string form, then plain path joining.
    const here = dirname(fileURLToPath(import.meta.url))
    const source = readFileSync(resolve(here, '../../src/pages/admin/A16Tags.tsx'), 'utf8')
    expect(source).not.toMatch(/from\s+'\.\.\/\.\.\/data(\/[^']*)?'/)
    expect(source).not.toMatch(/@tajwal\/seed-data/)
  })
})
