# Pagination — the system-wide contract (20 Sep 2026)

Status: DECIDED by the orchestrator after the read-only exploration lane's inventory
(121 list endpoints, 85 list screens — 122 endpoints as of 22 Sep, when
`GET /devices/badges` landed). Every implementation lane codes to this document.
Where this document and an existing file disagree, this document wins; where this
document is silent, CONVENTIONS §4 (INV-9) wins.

## 0. The rule in one line

Every list endpoint accepts `?page=&limit=`, returns ONE page of rows, and returns
`total_row_count` and `totals` computed by the server over the FULL filtered set.
Every list screen has a pager and never derives a number from `rows` that describes
the set.

## 1. Query contract (API)

- `page`: integer ≥ 1, default 1. `limit`: integer 1…500, default 50.
- Invalid (`page=0`, `limit=501`, `limit=abc`, negative, float): **422** in the standard
  error envelope. Never clamp silently.
- Declared ONCE in `packages/contracts/src/pagination.ts`:

  ```ts
  export const PAGE_LIMIT_DEFAULT = 50
  export const PAGE_LIMIT_MAX = 500
  const intFromQuery = (v: unknown) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v)
  export const pageQuerySchema = z.object({
    page: z.preprocess(intFromQuery, z.int().min(1).default(1)),
    limit: z.preprocess(intFromQuery, z.int().min(1).max(PAGE_LIMIT_MAX).default(PAGE_LIMIT_DEFAULT)),
  })
  export type PageQuery = z.infer<typeof pageQuerySchema>
  ```

  Every list query schema gets `...pageQuerySchema.shape` (via `.extend`), keeping its
  own `strictObject`-ness and filters. Endpoints with an inline `Record<string,string>`
  query parse `pageQuerySchema` explicitly. Existing per-endpoint `page`/`limit`
  preprocess variants are deleted, not kept alongside.
- `offset` is **removed**, not deprecated: the UI never sent it; the only callers are
  specs (`api/test/gates/p0/pagination-row-count.spec.ts`, rostering specs), which are
  converted to `page`/`limit`. An `offset` key on a strict schema is a 422 like any
  unknown key.
- `api/src/platform/http/pagination.ts`: `pageOf(query: PageQuery): PageWindow` →
  `{ page, limit, offset: (page-1)*limit }`. The old clamping parser goes.

## 2. Response contract

Unchanged envelope `{ rows, total_row_count, totals }` (CONVENTIONS §4). No `page`
block is added; the client knows what it asked for and computes
`pages = max(1, ceil(total_row_count / limit))`.

- `total_row_count` is the full filtered count — also when the page is empty
  (page beyond the end returns `rows: []` with the full count and full totals).
- Every list endpoint that today returns a bare array or an envelope without `totals`
  gets the standard envelope (`totals: {}` when there is genuinely nothing to total).
- **`totals` shapes are declared in contracts, not improvised.** For every key in the
  aggregate register (§6) the API lane adds `<resource>ListTotalsSchema` to the
  endpoint's contracts file and returns exactly that shape; the UI lane imports the
  type. A key the UI needs that is not in the register is a question to the
  orchestrator, not a local invention.

## 3. Server pattern (raw `pg`)

One statement, one snapshot, native pg types (money stays `numeric` → string on the
wire; **never `to_jsonb`/`json_agg` the rows** — it would turn `numeric` into JSON
numbers, which CONVENTIONS §6 forbids).

```sql
WITH filtered AS (
  SELECT <columns incl. every ORDER BY key> FROM … WHERE <scope + filters>
),
agg AS (
  SELECT count(*)::int AS total_row_count
       , COALESCE(sum(budget), 0)::numeric(18,4) AS budget_total   -- per endpoint
  FROM filtered
),
page AS (
  SELECT * FROM filtered ORDER BY <keys>, id LIMIT $n OFFSET $n+1
)
SELECT page.*, agg.total_row_count, agg.budget_total
FROM agg LEFT JOIN page ON true
ORDER BY page.<keys>, page.id
```

- Empty page → exactly one row with NULL page columns → `rows: []`, real count/totals.
- A shared helper `pagedList()` in `api/src/platform/http/pagination.ts` (or
  `platform/db`) builds and runs this from `{ select, from, where, values, orderBy,
  aggregates, mapRow }` so services don't hand-roll it; services with unusual joins
  may inline the same shape.
- **Every ORDER BY ends in a unique tie-breaker** (`id`, or the row's PK). Lists that
  sort in JS today move the sort into SQL.
- Sets computed in JS (roster variance, mismatch, approval queue post-filters, users
  admin) may page in memory, but `total_row_count`/`totals` are over the full computed
  set and the sort is deterministic. Note each such case in the lane report.
- Tenancy/scope predicates stay inside `filtered`. Paging never widens scope.

### Implementation notes

- `pagedList` accepts `aggregates` as a record of `alias → SQL expression over
  filtered`; the helper renders each entry as `expression AS alias` and validates the
  alias, so callers do not hand the helper a parsed select-list fragment.
- `orderBy` entries are columns of `filtered` with an optional `ASC`/`DESC` direction,
  never expressions, because the outer query re-qualifies them as `page.<column>`.
- JSONB is allowed inside an aggregate expression for keyed totals. Money values inside
  `jsonb_object_agg` must be `to_char(..., 'FM…0.0000')` strings, as work-packages'
  `by_client` aggregate does; rows themselves are never converted with `to_jsonb`.
- The shared helper materialises `filtered` once per request. That is intentional at
  this customer's scale; a lane paging a table above roughly 100k rows says so in its
  report instead of silently changing the pattern.

## 4. Option sources and fan-outs (client)

Hooks that fill a `<select>`, `SearchSelect`, `PersonPicker`, or feed `useFanOut`
request `page=1&limit=500`. The hook exposes `truncated: total_row_count > rows.length`;
a picker with `truncated` shows «القائمة مقتطعة — ضيّق البحث» and the caller must
have a server-side `q`. No `all=1` escape hatch. `useFanOut` requests `limit=500` per
child and surfaces `truncated` if any child overflows.

## 5. Client plumbing

- `usePage()` in `app/src/api/query-plumbing.ts`: URL search params via react-router
  `useSearchParams` (`?page=2&limit=50`; both routers used in prod/tests support it).
  Returns `{ page, limit, setPage, setLimit, resetPage }`. Every filter/search change
  calls `resetPage()` (page 1). Invalid URL values fall back to defaults client-side.
- `<Pager>` in `app/src/ui/Pager.tsx`, rendered beside `RowCount` (not inside
  `DataTable`): «السابق» / «التالي», «صفحة N من M», «عرض X–Y من أصل Z». RTL: previous
  on the right with a right-facing chevron, next on the left. 44×44px targets.
  Prev disabled on page 1, next on the last page. Hidden only when
  `total_row_count <= limit`.
- Hooks take `{ page, limit, ...filters }`, put the same object in the query key, and
  use `placeholderData: keepPreviousData`.
- `DataTable`: `Col.total` no longer sums page rows for pageable tables. Add a
  `totals` prop (the server block); a column's `total` receives `(rows, totals)` and a
  pageable table's totals MUST read from `totals`. The footer count uses the
  `totalRowCount` prop (falls back to `rows.length` only for bounded child tables).
  `RowCount n={total_row_count}` everywhere.
- Client-side filters that define the result set move to the server as query params
  (§7 of the exploration report — A02, A03 `q`, A07, A08, A18, T07 `blocks_close`,
  T12, P05, P06, P07, P10, P13, R05). Local filtering stays only for bounded child
  data (one payslip, one day, one yearly plan, a matrix, a diff).

## 6. Aggregate register (server `totals` keys that replace client-side sums)

| Endpoint | totals keys (all counts `int`; money `numeric(18,4)` as string) |
|---|---|
| `GET /work-packages` | `budget_total`, `consumed_total`, `remaining_total`, `by_client: { [client_id]: { count, budget_total, consumed_total } }` |
| `GET /sites/:id/departments`, `GET /departments` | `outside_base_contract_count` |
| `GET /price-lists/:id/items` | `inversion_count` |
| `GET /lookups/:kind` | `archived_count`, `unreferenced_count` |
| `GET /holidays` | `active_count`, `warning_pair_count`, `affected_pattern_count` |
| `GET /rule-sets` | `pending_count` |
| `GET /site-profiles` | `original_count`, `cloned_count` |
| `GET /users` | `active_count`, `suspended_count`, `external_count` |
| `GET /tags` | `contract_tag_count`, `person_tag_count` |
| `GET /delegations` | `open_count` |
| `GET /users/external` | `active_count`, `suspended_count`, `invited_count`, `due_soon_count` |
| `GET /review-queue` | existing totals; `blocks_close` becomes a server filter |
| `GET /devices/health` | existing + `breaching_count`, `by_site: { [site_id]: { total, breaching } }` |
| `GET /devices/badges` — LANDED 22 Sep | `live`, `ended`, `by_device_serial: { [serial]: count }`. The register's own pattern, already built rather than owed: A15's «عدد البطاقات» column and «بطاقات مسجّلة» KPI read these instead of counting `packages/seed-data` rows. `by_device_serial` spans the `site`-narrowed estate and is NEVER narrowed by the `device` filter (INV-9) — that is what lets one call fill a per-row column the page never fetched the rows for. |
| `GET /persons/:id/contracts` | `active_count` |
| `GET /persons/:id/identifiers` | `live_count` |
| `GET /persons/:id/financial-account` (installments) | `posted_count` |
| `GET /payroll/periods` | `closed_count`, `proposed_count`, `open_count`, `late_count` |
| `GET /leave-requests` | `requested_count`, `approved_count`, `rejected_count`, `capped_count` |
| `GET /settlement-components` | `positive_count`, `negative_count` |
| `GET /ss-assessments` | `assessed_count`, `warning_count`, `covered_count`, `unenrolled_count`, `overridden_count` |
| `GET /payments` | `by_channel: { [channel]: { count, amount_total } }`, `amount_total` |
| `GET /patterns` | `generated_count`, `personal_count`, `period_seconds_total` |
| `GET /assignments` | `distinct_person_count` |
| `GET /special-periods` | `unconfirmed_count`, `override_count` |
| `GET /transition-days` | `affected_people_count`, `flip_count` |
| `GET /internal-transfers` | `by_status: {…count}`, `by_kind: {…count}` |
| `GET /advances` | `by_status: {…count}`, `outstanding_total` |
| `GET /payroll/runs/:id/payslips` | keep `gross`, `deductions`, `net` full-set (move into the agg CTE) |

Everything else: `totals: {}` unless the endpoint already returns domain totals (keep
them, computed over the full set).

## 7. Exemptions (explicitly NOT paged — keep their shape and their 422-on-`page` specs)

`/attendance/grid`, `/attendance/person-month`, `/attendance/roster-vs-actual`,
`/travel-matrix`, `/metrics/attendance`, `/classification/{day,person-day,summary}`,
`/required-hours`, `/roster-hours`, `/portal/client/sheets/{daily,monthly}`,
`/portal/me/payslip`, `/payslips/:id`, `/persons/:id/payslip`, `/pay-cycles/:id/halves`,
`/approval-chains/resolve`, `/traces/:id`, `/patterns/:id/days`,
`/mobilization/batches/:id`, `/imports/:id/cleaning-report`, `/sync/reference-data`,
`/devices/alert-rules`, `/queue-slas`, `/rule-sets/:id` (embedded rules),
`/rule-sets/:a/diff/:b`, `/completeness-reports/:id`, `/payroll/runs/:a/diff/:b`,
`/payroll/periods/:id/close-blockers`, `/advances/reconciliation`,
`/persons/:id/financial-account` (nested ledgers, currently empty — page later with the
ledger work), `/punches` (one person/day).

Screens still on `@tajwal/seed-data` with no endpoint (B01–B06, E09, RP1–RP3) are out
of scope: paging a seed array is theatre. They page when they are wired.

## 8. Tests

API, per paged endpoint (use `limit=2` so the assertion doesn't depend on the default):
page 1 and 2 disjoint; union = ordered full set; `total_row_count` and every `totals`
key identical on both pages; deterministic order under equal business timestamps;
`limit=500` ok, `limit=501` / `limit=0` / `limit=x` / `page=0` → 422; page beyond the
end → `rows: []` + full count + full totals; a filter change changes the counted set.
One shared spec helper (`api/test/support/paging.ts`) so lanes don't copy-paste it.

App, per paged screen: «صفحة 2 من M» renders; next sends `page=2` (assert on the
stubbed fetch URL); previous returns to 1; the table does not blank between pages;
changing a filter/search sends `page=1`; the row-range text uses `total_row_count`;
KPI tiles read `totals`, not `rows`.

## 9. Lanes

| Lane | Owns | Runs |
|---|---|---|
| 1 plumbing | contracts `pagination.ts` + ALL `*ListTotalsSchema` from §6; api `pagination.ts` (`pageOf`, `pagedList`) + its spec; `api/test/support/paging.ts`; app `usePage`, `Pager`, `DataTable` totals, `useFanOut`, `qs`; **work-packages end-to-end as the reference** (api + `org.ts` + A03 + specs) | first, alone |
| 2 api-kernel | `api/src/kernel/**`, matching contracts + specs | parallel after 1 |
| 3 api-ops | `api/src/operations/**` (attendance, rostering), sync, matching contracts + specs | parallel after 1 |
| 4 api-money-workflow | `api/src/money/**`, workflow, portals, matching contracts + specs | parallel after 1 |
| 5 ui-admin | `app/src/api/{org,lookups,users,rules,tags,site-profiles,devices,workflow,close,delegations,authorisations}.ts`, `app/src/pages/admin/**` + specs | parallel after 1 |
| 6 ui-ops | `app/src/api/{attendance,queues,imports,punches,sheets,sync,rostering,classification}.ts`, `app/src/pages/{attendance,roster}/**` + specs | parallel after 1 |
| 7 ui-people-money | `app/src/api/{identity,onboarding,employee,payroll,cycles,advances,leave,settlements,ss,transfers,disbursement,overrides,portal,notifications,periods}.ts`, `app/src/pages/{employee,payroll,portal}/**` + specs | parallel after 1 |

UI lanes code against the contracts totals types from lane 1 and stub fetch in specs;
they do not wait for the API lanes. The orchestrator runs every api spec (the codex
sandbox cannot reach Postgres), reviews every diff, and merges.
