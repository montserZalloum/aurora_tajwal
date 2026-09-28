import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PersonListRow } from '@tajwal/contracts'
import type { RoleRow, UserListTotals, UserRow } from '@tajwal/contracts'
import A13Users from '../../src/pages/admin/A13Users'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

/**
 * Gap #004, app half — the A-13 invitation form must collect a PERSON for an
 * `employee_self_service` invitation (spec §2.10; `A13Users.tsx`).
 *
 * The role option was already in the picker — ESS is `realm = 'staff'`, so the old
 * `realm === 'staff'` filter swept it in with every ordinary staff role — but the form
 * sent no `person_id`, and S-1 reads ONLY `user_account.person_id`. This file pins the
 * three things the fix must show: choosing ESS reveals a person picker and blocks submit
 * until a person is chosen; the payload carries the person; and an existing ESS row can
 * be relinked with a reason.
 *
 * `fetch` is stubbed with the same fixture shape the server really answers, copied from
 * `a13.spec.tsx`.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A13 = screenDef('A-13')

const ROLE_HR = '01ROLE000000000000000000HR'
const ROLE_ESS = '01ROLE00000000000000ESSROLE1'
const PERSON_ONE = '01PERSON00000000000000080228'
const PERSON_TWO = '01PERSON00000000000000090002'

const ROLE_ROWS: RoleRow[] = [
  {
    id: ROLE_HR, code: 'hr', name_ar: 'الموارد البشرية', name_en: null,
    realm: 'staff', is_system: true, description: null, user_count: 1,
  },
  {
    id: ROLE_ESS, code: 'employee_self_service', name_ar: 'الخدمة الذاتية للموظف', name_en: null,
    realm: 'staff', is_system: true, description: null, user_count: 1,
  },
]

const hrUser: UserRow = {
  id: '01USER0000000000000000133',
  realm: 'staff',
  login: 'U-133',
  display_name: 'ريم الشوابكة',
  status: 'active',
  legal_entity_id: 'TAJWAL',
  person_id: null,
  client_id: null,
  last_login_at: '2026-08-25T16:20:00+03:00',
  created_at: '2026-01-01T08:00:00+03:00',
  is_self: false,
  roles: [
    { role_id: ROLE_HR, code: 'hr', name_ar: 'الموارد البشرية', valid_from: '2026-01-01', valid_to: null, withdrawn_at: null },
  ],
  scopes: [],
}

/** An existing ESS login already bound to person one — the row the relink flow edits. */
const essUser: UserRow = {
  id: '01USER0000000000000000301',
  realm: 'staff',
  login: 'U-301',
  display_name: 'إبراهيم السعودي',
  status: 'active',
  legal_entity_id: 'TAJWAL',
  person_id: PERSON_ONE,
  person_name_ar: 'إبراهيم السعودي',
  person_master_job_number: '80228',
  client_id: null,
  last_login_at: '2026-08-26T07:10:00+03:00',
  created_at: '2026-02-01T08:00:00+03:00',
  is_self: false,
  roles: [
    { role_id: ROLE_ESS, code: 'employee_self_service', name_ar: 'الخدمة الذاتية للموظف', valid_from: '2026-02-01', valid_to: null, withdrawn_at: null },
  ],
  scopes: [],
}

/** The invitation this file sends. */
const essInvited: UserRow = {
  id: '01USER0000000000000000401',
  realm: 'staff',
  login: 'E-401',
  display_name: 'محمود القاضي',
  status: 'invited',
  legal_entity_id: 'TAJWAL',
  person_id: PERSON_TWO,
  person_name_ar: 'محمود القاضي',
  person_master_job_number: '90002',
  client_id: null,
  last_login_at: null,
  created_at: '2026-09-01T09:00:00+03:00',
  is_self: false,
  roles: [
    { role_id: ROLE_ESS, code: 'employee_self_service', name_ar: 'الخدمة الذاتية للموظف', valid_from: '2026-09-01', valid_to: null, withdrawn_at: null },
  ],
  scopes: [],
}

const personOne: PersonListRow = {
  id: PERSON_ONE, master_job_number: '80228', name_ar: 'إبراهيم السعودي', status: 'active',
  sites: [], attendance_types: [], tags: [], merged: false,
}
const personTwo: PersonListRow = {
  id: PERSON_TWO, master_job_number: '90002', name_ar: 'محمود القاضي', status: 'active',
  sites: [], attendance_types: [], tags: [], merged: false,
}

function listOf<T>(rows: T[], totals: Record<string, unknown> = {}): { rows: T[]; total_row_count: number; totals: Record<string, unknown> } {
  return { rows, total_row_count: rows.length, totals }
}

function usersList(rows: UserRow[], total = rows.length): { rows: UserRow[]; total_row_count: number; totals: UserListTotals } {
  return {
    rows,
    total_row_count: total,
    totals: {
      active_count: rows.filter((row) => row.status === 'active').length,
      suspended_count: rows.filter((row) => row.status === 'suspended').length,
      external_count: rows.filter((row) => row.realm === 'external').length,
    },
  }
}

// ── the fetch stub (copied from `a13.spec.tsx`) ─────────────────────────────

type Recorded = {
  method: string
  url: string
  path: string
  query: URLSearchParams
  body: Record<string, unknown> | undefined
  headers: Headers
}
type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply | ((match: RegExpExecArray, request: Recorded) => Reply) }

let routes: Route[] = []
let calls: Recorded[] = []

function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  routes = []
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = String(input)
      const parsed = new URL(url, 'http://tajwal.test')
      const recorded: Recorded = {
        method: (init.method ?? 'GET').toUpperCase(),
        url,
        path: parsed.pathname,
        query: parsed.searchParams,
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
        headers: new Headers(init.headers as HeadersInit | undefined),
      }
      calls.push(recorded)
      for (const route of routes) {
        const match = route.path.exec(recorded.path)
        if (!match || route.method !== recorded.method) continue
        const { status = 200, body } =
          typeof route.reply === 'function' ? route.reply(match, recorded) : route.reply
        return Promise.resolve(
          new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
        )
      }
      return Promise.resolve(
        new Response(JSON.stringify({ code: 'NoRouteInSpec', message_ar: 'لا يوجد ردّ', message_en: `no route for ${recorded.method} ${url}` }), {
          status: 501,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function serveDirectory() {
  serve('GET', /^\/api\/users$/, { body: usersList([hrUser, essUser]) })
  serve('GET', /^\/api\/roles$/, { body: listOf(ROLE_ROWS) })
  serve('GET', /^\/api\/roles\/([^/]+)\/field-visibility$/, { body: listOf([]) })
  serve('GET', /^\/api\/persons$/, { body: listOf([personOne, personTwo]) })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A13.path]}>
        <A13Users screen={A13} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.path))
}

function userRow(name: string): HTMLElement {
  const row = screen.getAllByRole('row').find((candidate) => (candidate.textContent ?? '').includes(name))
  if (!row) throw new Error(`A-13 shows no row for «${name}»`)
  return row
}

function typeInto(label: RegExp, value: string) {
  const [field] = screen.queryAllByLabelText(label)
  if (field) fireEvent.change(field, { target: { value } })
}

function chooseOption(value: string, label: RegExp) {
  for (const select of Array.from(document.querySelectorAll<HTMLSelectElement>('select'))) {
    const option = Array.from(select.options).find((candidate) => candidate.value === value)
      ?? Array.from(select.options).find((candidate) => label.test(candidate.textContent ?? ''))
    if (!option) continue
    fireEvent.change(select, { target: { value: option.value } })
    return
  }
}

/** Open a `PersonPicker` by its root test id and click the option whose text names `name`. */
async function pickPerson(rootTestId: string, name: string) {
  const root = screen.getByTestId(rootTestId)
  const input = within(root).getByRole('textbox')
  fireEvent.focus(input)
  const option = await waitFor(() => {
    const found = screen.getAllByRole('option').find((candidate) => (candidate.textContent ?? '').includes(name))
    if (!found) throw new Error(`the person picker shows no option for «${name}»`)
    return found
  })
  fireEvent.click(option)
}

describe('A-13 · inviting an employee_self_service account requires a person', () => {
  it('reveals the person picker for ESS, defaults the name, and sends person_id', async () => {
    serveDirectory()
    let invited = false
    serve('GET', /^\/api\/users$/, () => ({ body: usersList(invited ? [hrUser, essUser, essInvited] : [hrUser, essUser]) }))
    serve('POST', /^\/api\/users\/invite$/, () => {
      invited = true
      return { body: { user: essInvited, token: 'tok-ess-401', expiresAt: '2026-09-04T09:00:00+03:00' } }
    })

    mount()
    await waitFor(() => userRow('ريم الشوابكة'))
    fireEvent.click(screen.getByTestId(TESTIDS.a13.invite))

    typeInto(/بريد|إيميل/, 'mahmoud@tajwal.example')
    typeInto(/الدخول|اسم الدخول|الحساب/, 'E-401')
    chooseOption(ROLE_ESS, /الخدمة الذاتية/)

    // The person field is part of choosing ESS, not an optional extra.
    const picker = await waitFor(() => screen.getByTestId(TESTIDS.a13.invitePerson))
    expect(picker).toBeTruthy()
    await pickPerson(TESTIDS.a13.invitePerson, 'محمود القاضي')

    // The name defaults from the person.
    const name = screen.getByTestId(TESTIDS.a13.inviteName) as HTMLInputElement
    expect(name.value).toBe('محمود القاضي')

    fireEvent.click(screen.getByTestId(TESTIDS.a13.submitInvite))

    const [post] = await waitFor(() => {
      const sent = callsTo('POST', /^\/api\/users\/invite$/)
      if (sent.length === 0) throw new Error('the ESS invite sent nothing')
      return sent
    })
    expect(post?.body?.['person_id']).toBe(PERSON_TWO)
    expect(post?.body?.['roles']).toEqual([ROLE_ESS])
    expect(post?.body?.['realm']).toBe('staff')
  })

  it('GAP-001: a refused ESS invite shows its reason INSIDE the open dialog (the login already linked)', async () => {
    serveDirectory()
    const refusal = 'لهذا الموظف حساب خدمة ذاتية قائم بالفعل باسم الدخول E-201'
    serve('POST', /^\/api\/users\/invite$/, {
      status: 409,
      body: { code: 'EssPersonAlreadyLinked', message_ar: refusal, message_en: 'this person already has a live ESS account (E-201)' },
    })

    mount()
    await waitFor(() => userRow('ريم الشوابكة'))
    fireEvent.click(screen.getByTestId(TESTIDS.a13.invite))
    typeInto(/بريد|إيميل/, 'mahmoud@tajwal.example')
    typeInto(/الدخول|اسم الدخول|الحساب/, 'E-402')
    chooseOption(ROLE_ESS, /الخدمة الذاتية/)
    await waitFor(() => screen.getByTestId(TESTIDS.a13.invitePerson))
    await pickPerson(TESTIDS.a13.invitePerson, 'محمود القاضي')
    fireEvent.click(screen.getByTestId(TESTIDS.a13.submitInvite))

    const dialog = screen.getByTestId(TESTIDS.a13.inviteDialog)
    const error = await waitFor(() => within(dialog).getByTestId(TESTIDS.a13.inviteError))
    expect(error.textContent, 'the refusal naming the existing login must be readable in the dialog').toContain('E-201')
    // One place only while the dialog is open — no second copy hidden behind the modal.
    expect(screen.queryAllByText(refusal)).toHaveLength(1)
  })

  it('blocks submit while ESS is chosen but no person is picked', async () => {
    serveDirectory()
    mount()
    await waitFor(() => userRow('ريم الشوابكة'))
    fireEvent.click(screen.getByTestId(TESTIDS.a13.invite))

    typeInto(/الاسم|اسم المستخدم/, 'لمى الحوراني')
    typeInto(/الدخول|اسم الدخول|الحساب/, 'E-402')
    typeInto(/بريد|إيميل/, 'lama@tajwal.example')
    chooseOption(ROLE_ESS, /الخدمة الذاتية/)

    await waitFor(() => screen.getByTestId(TESTIDS.a13.invitePerson))
    const submit = screen.getByTestId(TESTIDS.a13.submitInvite) as HTMLButtonElement
    expect(submit.disabled, 'ESS invite without a person was offered as submittable').toBe(true)

    fireEvent.click(submit)
    await waitFor(() => expect(callsTo('POST', /^\/api\/users\/invite$/)).toHaveLength(0))
  })
})

describe('A-13 · relinking an existing ESS account', () => {
  it('shows the linked person and posts the new person with a reason', async () => {
    serveDirectory()
    serve('POST', /^\/api\/users\/[^/]+\/link-person$/, { body: { ...essUser, person_id: PERSON_TWO, person_name_ar: 'محمود القاضي', person_master_job_number: '90002' } })

    mount()
    const row = await waitFor(() => userRow('إبراهيم السعودي'))
    // The directory shows WHERE the login points, by name and job number.
    expect(within(row).getByText('80228')).toBeTruthy()

    const [linkButton] = within(row).queryAllByRole('button', { name: /ربط بموظف|تغيير الموظف/ })
    if (!linkButton) throw new Error('the ESS row offers no relink control')
    fireEvent.click(linkButton)

    await pickPerson(TESTIDS.a13.linkPersonPicker, 'محمود القاضي')
    const reason = screen.getByTestId(TESTIDS.a13.linkPersonReason)
    fireEvent.change(reason, { target: { value: 'نُقل الموظف إلى قسم آخر' } })
    fireEvent.click(screen.getByTestId(TESTIDS.a13.confirmLinkPerson))

    const [post] = await waitFor(() => {
      const sent = callsTo('POST', /^\/api\/users\/[^/]+\/link-person$/)
      if (sent.length === 0) throw new Error('relinking sent nothing')
      return sent
    })
    expect(post?.path).toBe(`/api/users/${essUser.id}/link-person`)
    expect(post?.body?.['person_id']).toBe(PERSON_TWO)
    expect(String(post?.body?.['reason'] ?? '').trim().length).toBeGreaterThan(2)
    expect(post?.headers.get('Idempotency-Key')).toBeTruthy()
  })
})
