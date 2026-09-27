# Global Work Context («سياق العمل») — system-wide plan

**Status:** plan only. Nothing in `app/`, `api/`, `packages/`, the database or the tests has been changed. Implementation needs the owner's explicit approval.

**Revision 3 — 25 Sep 2026.** Every decision is now settled (§12). Revision 3 records D-5 to D-10 and D-12. It also turns the payment-file item into **CH-1**, a proposed change to intended behaviour rather than a confirmed bug (§8.2). **These decisions do not authorise implementation.**

**Revision 2 — 24 Sep 2026.** This revision applied the owner's decisions:

- There is no share-link or snapshot feature.
- Availability follows permissions and authorized scope, never role names.
- Existing issues are split into foundation blockers, module prerequisites and independent bugs.
- High-priority items (§8) are separated out.
- Every screen stays in scope, including disconnected ones.
- The persistence and lifetime defaults are approved.

**Baseline:** written against `main` @ `6868674` and the working tree of that day. Billing was also read on the unmerged `issues/p7-w3` (tip `c10f6b1`).

**Scope:** every routed screen in `app/src/nav/screens.ts` (84), plus Home, Login and AcceptInvitation.

How to read this document:

- **Repository findings** (§2) are facts with file:line evidence.
- **Recommendations** are marked **Rec.**
- **Assumptions and decisions** are in §12. Each decision is marked **Settled** or **Open**, and each open one has a preferred default.

---

## 1. Summary

A user sets a **Work Context** once in the shell. It has five dimensions, all optional: client, site, department, month and employee. The month is either "the current month" or a fixed month.

Each screen declares which dimensions it supports and how it uses them. One shared resolver decides the effective value **per field**:

> **explicit page selection (URL-backed) → compatible global value → the page's existing fallback**

Each field has three states: *inherit*, *explicit value* and *explicit all*.

- **Page state lives in the URL** so that reload and back/forward work. There is **no** share-link feature, and the existing deep links keep working.
- **The global context is per tab.** It starts from the user's last saved context in that browser and is revalidated against current permissions and entities every time it is restored. A page never changes it. It is never synced live between tabs. It is never used as authority: server scope stays authoritative.
- **Which dimensions a user sees follows their permissions and authorized scope** (§3.1). Access is never broadened to make a filter available.

Five facts from the audit shape the design:

1. **Filter state is kept in page memory, not the URL.** Almost all of it is `useState` (§2.2). URL-backed page state has to be introduced screen by screen.
2. **API query schemas are strict.** 117 of 121 are strict, so an undeclared param gets a 422, and param names drift (§2.4). The context is mapped by an explicit per-screen adapter and never injected into requests.
3. **An employee's placement and "the month" are not single values.** An employee's placement is a set of contracts, so they may be on several sites at once. "Month" means three different things: calendar month, accounting period (department × month) and free-date pay cycle (§2.5).
4. **Many writes take their target from filter state or from a silent first-row fallback** (§2.7). The write-safety rules in §3.8 are part of every integration.
5. **Some screens are disconnected or mock.** Billing on `main`, B-7's unwritten page, E-9 and RP-1..3 fall in this group. They stay in scope with explicit dependencies (§6.9), and they are not rebuilt by this feature.

The plan has three parts: a shared foundation, backend params, and one integration package per module (§9). Two items found by the audit are specified separately (§8) and do not wait for the feature:

- **HP-1** is a high-priority authorization fix.
- **CH-1** is a proposed change to the payment file's intended behaviour. It is reviewed on its own. A registry test makes coverage enforceable: every screen must declare its context spec, including the screens that use none.

---

## 2. Repository findings

### 2.1 Shell, routing and registry

- **Routes are flat.** `App.tsx:10-16` maps every `SCREENS` entry to `<ScreenGate>` inside `<AppShell>`. There are no path params, so record ids travel as search params (§2.6).
- **The registry.** `nav/screens.ts` (`ScreenDef`, lines 6-51) holds the id, `permission`, optional `alsoPermission`, module, path and a lazy component. It is the natural home for each screen's context spec.
- **The shell.** `shell/AppShell.tsx` stacks TopBar, then Sidebar + Outlet, then StatusBar.
  - `TopBar.tsx` hosts the screen search and the menus.
  - `StatusBar.tsx` shows the session and realm.
  - `ScreenGate.tsx` locks a screen whose permission is missing and fails open while `me` is unknown. The API is the security boundary.
- **The page slot.** `ui/Page.tsx:10-62` gives each screen an optional **`toolbar`** row, described as "filters and context selectors". The page context bar goes there.
- **Stack.** React Router 7 (`BrowserRouter`) and TanStack Query v5.

### 2.2 How pages hold filter state today

- **Almost all filter state is `useState`** and is lost on navigation or reload. Only these live in the URL:
  - Paging (`usePage`, `api/query-plumbing.ts:99-137`), namespaced per list.
  - A few ids, **read once at mount and never written back**:
    - R-3 `?site&period&cycle`, R-2 `?cycle`
    - C-1 `?department_id&date`
    - T-5 `?batch`
    - E-4 `?person&badge&device&returnTo`
    - A-10 `?set&rule&param`, A-12 `?set`
    - E-7 `?draft`
    - A-7 `?q`, A-8 `?archived`
- **Remembered values.** `lib/remembered-choice.ts` stores the last day or month per screen in `localStorage` for T-2, T-6, T-8 and P-4. **The keys are not user-scoped**, so they survive a change of user in the same browser.
- **The shared scope hook.** `pages/attendance/site-department-scope.ts:16-48` serves T-1, T-2, T-3 and T-8. It falls back to `sites[0]` and `departments[0]`, and it refuses a department that is not in the effective site (lines 23-25). That is the only compatibility rule in the app today.
- **Fallbacks come in four styles:**

  | Style | Screens |
  |---|---|
  | «الكل» by default | T-7, T-12, T-13, R-1, R-3, R-5, R-7, R-11, E-1, A-3, A-15 |
  | First option, no «all» | T-1..T-3 and T-8 site; R-6; R-9; R-10 client; A-1; A-4; A-14; A-16; P-2 `cells[0]`; P-11 `periods[0]`; C-1/C-2 department |
  | Empty until picked | R-3 month; E-2/E-3 person |
  | Hard-coded | T-3 `2026-08-16`; T-9 `2026-08-18`; P-10 `['2026-08','2026-09']`; P-9 `2026-04-13…2026-05-17`; E-8 `2026-04-15`; E-10 `2026-08-26`; A-17 `2026-08`; R-4 two start dates; R-5 current year only |

- **No page distinguishes an explicit pick from a fallback.** "All" is encoded as `''`, `'all'`, `'الكل'` or `undefined`, depending on the screen.
- **Some filters are applied client-side over server-paged lists**, so the count and the pager are wrong. This happens on:
  - A-2 «مغلقة», A-7, A-8 archive, A-9 dry-run
  - A-13 and A-18 (switch to 500 rows)
  - R-10 sort, R-11 rule
  - P-1 late, P-5 status, P-6 status, P-13 kind/search
  - T-12 site options, which come from the response

### 2.3 Permissions, catalogues and pickers

- **Org catalogues are not scope-filtered server-side.** `/clients`, `/sites`, `/departments` and `/work-packages` are gated only by their read permission: `org.client.read`, `org.site.read`, `org.department.read` and `org.work_package.read` (`kernel/org/*.controller.ts`).
- **Holding one of these permissions does not imply the others.** The permission matrix (`api/test/authz/matrix.ts:867-933`) grants `org.site.read` and `org.department.read` more widely than `org.client.read`, so some users can read sites but not clients.
- **The tree is in the rows.** `SiteRow.client_id` and `DepartmentRow.site_id` (`packages/contracts/src/org.ts:378-381, 435-438`).
- **Employee picker.** `ui/PersonPicker.tsx` calls `GET /persons?q=`. That endpoint is gated by `identity.person.read` or `portals.person.read`, scope-filtered at contract level, and audited per request (`kernel/identity/search.ts:252`). The picker has no site prop, though `/persons` accepts `site`.
- **`MeResponse`** (`api/auth.ts:31-40`) carries `realm`, `permissions[]` and `scopes[]` (`{kind, ref}` for legal_entity, client, site, department and work_package, ids only).
- **Portal catalogues.**
  - External sessions get their departments from `GET /portal/client/departments`, narrowed by client and data scope (PD-473, `client-portal.service.ts:228-251`).
  - Self-service sessions have `/portal/me/*` only.

### 2.4 API constraints

- **Strict schemas.** 117 of the 121 query schemas are `z.strictObject`, and an unknown key returns **422** (`platform/http/validation.pipe.ts:19-44`).
- **Param names drift:**
  - `site` vs `site_id`
  - `department` vs `department_id`
  - `client` vs `client_id`
  - `person` (never `employee`)
  - `period` (never `month`)
  - `contract` means the commercial contract in billing and org, and the employment contract in rostering and attendance.
- **Client is rarely a filter.** It is accepted only by `/sites`, `/work-packages`, `/invoices`, `/quotations`, `/roster-variance`, `/required-hours`, `/roster-hours` and `/users/external`, and through scope params by `/profitability` and `/approval-chains`. No attendance or payroll list accepts it. No payroll list accepts department either.
- **Department semantics differ by endpoint:**
  - **"may use"** (own + site-wide) on `/patterns` and `/cycles`, since `8dbbdce`
  - **exact** on assignments, transition days, projections, variance and declarations
  - **exact site** on `/shift-types`, which hides the NULL-site types
  - **`scope_ref`-exact** on `/special-periods`
- **Required dimensions.** These endpoints need the dimension to be set:
  - `/attendance/grid` needs `department` and `period`.
  - The portal sheets need `department_id`.
  - `/price-lists`, `/non-labor-items` and `/coverage-commitment` need a commercial `contract`.
  - `/persons/:id/payslip` needs `period`.
  - `/sync/reference-data` needs `site`.
- **Totals.** The list envelope `{rows, total_row_count, totals}` computes totals over the whole filtered set (INV-9).
- **No server-side per-user preference storage exists.**

### 2.5 Data model

- **The org tree is strict.** A department has exactly one site (`0101_org.sql:138`), and a site has exactly one client (`:108`). Work packages hang off the client.
  - A department's `site_id` **can** still change in place (`department.service.ts:106-113`).
  - Departments are dated, and reopening one creates a new row.
- **Employee placement is per `employment_contract`.**
  - Site is required; department and work package are optional.
  - Contracts are dated `[from, to)`.
  - Concurrent contracts are the normal case (`0103_identity.sql:143-197`; `api/test/gates/p1/two-concurrent-contracts.spec.ts`).
  - So an employee's site, department or client in a month is a **set** (0..n), taken from the contracts that overlap the month (`person-month.service.ts:55-72`). `/persons` answers "live today" only.
- **Time comes in different shapes:**
  - calendar month `yyyy-MM` (almost every `period` param)
  - **accounting period**: department × month, addressed by id, absent until the first run (PD-400, `0502_accounting_period.sql`)
  - **pay cycle** (free-date): dated, legal-entity-wide, no site or department (`0501_pay_cycle.sql`)
  - day, week, as-of date, and ranges (B-4, RP-4, T-5)

  A rostering "cycle" is a shift rotation, not a time period. The business timezone is Asia/Amman.

### 2.6 Record-identity routes and existing deep links

- **The person key varies by screen.**
  - E-2 reads `?id`, then `?person`; `params.id` is dead code (`E02EmployeeFile.tsx:103`).
  - E-3, E-4 and E-6 read `?person`, then `?id`.
  - E-10, P-4, P-5 and P-12 take no id from the URL.
- **Other record keys:** E-7 `?draft`, T-5 `?batch`, A-10 `?set&rule&param`, A-12 `?set`, R-2 `?cycle`.
- **These deep links exist today and must keep working:**
  - E-1 → E-2 `?id`; E-1/E-2 → E-3 `?person`
  - T-5 ↔ E-4 `?badge&device&returnTo` / `?batch`
  - R-2 → R-3 `?site&period&cycle`; R-3 → R-2 `?cycle`
  - the server-built `fix_link`s into A-10 `?set&rule&param`
  - the A-9 → A-12 `?set` flow
  - N-1 notification links (for example `/employee/field-onboarding?draft=`)
  - C-1 `?department_id&date`
  - P-1/P-2/P-11 → T-7 `?kind` / `?item` / `?queue_item_id`. These are **ignored by T-7 today**.

### 2.7 Writes whose target comes from filter state or a silent fallback

| Screen | Write | Target today |
|---|---|---|
| T-1 | Ctrl+D suggest, paste | page department + month |
| T-2 | sign-off | page department + day → `sheets.rows[0]` |
| T-10 | offline `sheet_sign` | page department + day |
| T-5 | upload | `uploadSiteId` → `sites[0]` |
| R-6 | flip | first site / department / contract |
| R-9 | declaration import | client → first contract → site → department + period |
| P-2 | payroll run | picker → **`cells[0]`**; Run stays enabled |
| P-11 | close actions | picker → **`periods[0]`**; `periodId ?? year_month` gives a 404 for never-run months (`:104-106`) |
| P-10 | generate payment file | screen shows a month; the file takes every unfiled instruction of the channel, by design today (§8.2, CH-1) |
| P-12 | settlement | preview uses the month; the write uses the cycle if one is chosen |
| P-6 / P-7 / P-9 | new record | `persons[0]` |
| C-1 / C-2 | batch approve | page department + day/month |
| E-8 | mobilization batch | first site; `department_id` always `null` |
| A-2 / A-3 / A-15 | create dialogs | selected site's client / filter client / `sites[0]` |
| A-12 / A-14 / A-16 | edit targets | first draft set / `chains[0]` / `tags[0]` |
| B-1 / B-2 (p7-w3) | run, issue | `contracts[0]` + period |

### 2.8 Realms and devices

- **Realm is a server fact, not a UI choice.**
  - External sessions can hold only `portals.*` codes (`permission.guard.ts:50-55`).
  - Their client is fixed by `external_user_link.client_id`, and a foreign department returns an audited 403 (`portal-scope.ts:41-81`, PD-459).
  - Self-service sessions are bound to `user_account.person_id` (`portal-scope.ts:83-101`).
- **Tablets (PWA).**
  - T-10's site is the tablet's provisioned site (`pwa/device.ts`).
  - T-11's «site» control is `setDeviceSite()`, which **re-provisions the device**.
  - Both work offline from Dexie.

---

## 3. Product model

### 3.1 Dimensions, and who can use them

| Dimension | Value | Available to a session when… | Option list |
|---|---|---|---|
| Client | one client id | it holds `org.client.read`. For external sessions the client is implicit and read-only (their own) | `/clients` ∩ authorized scope |
| Site | one site id | it holds `org.site.read` | `/sites` ∩ authorized scope; narrowed by the client if one is set |
| Department | one department id | it holds `org.department.read`. External sessions with `portals.client.view` use `/portal/client/departments` | catalogue ∩ authorized scope; narrowed by the site |
| Month | `current` or `fixed(yyyy-MM)` | always, because it is not a data authorization | — |
| Employee | one person id | it holds `identity.person.read` or `portals.person.read` | server search `/persons?q=` (already scope-filtered) |

**Rules. These are Settled.**

- **Permissions and scope decide availability, never role names.** The shell reads `me.permissions`, `me.scopes` and `me.realm` from `/auth/me`. A dimension the session cannot read is not offered. No code mentions `site_supervisor`, `department_head` or any other role.
- **Access is never broadened for a filter.** No new endpoint exposes names or ids the session cannot already read. For example, a session with `org.site.read` but without `org.client.read` sees the site and department levels, and has no client level at all.
- **Authorized scope** means `me.scopes` expanded per PD-45:
  - a legal_entity grant covers everything;
  - a client grant covers that client's sites and departments;
  - a site grant covers its departments.

  The client-side check is a convenience. The server stays authoritative.
- **Availability also depends on the screen.** A screen whose own permission is missing is locked by `ScreenGate` as today. The context never changes that.
- **The org dimensions form one chain.** Choosing a department fills in its site and client, as far as the session can read them. Clearing the site clears the department. An inconsistent tuple is never saved.
- **All combinations are allowed:** month only, employee only, and any valid mix.

### 3.2 Field states on a page

| State | URL | Meaning |
|---|---|---|
| **Inherit** | param absent | the compatible global value, or else the page fallback |
| **Explicit value** | `site=<id>` | this page visit only |
| **Explicit all** | `site=all` | do not inherit a restriction; only where the screen and endpoint support "all" and within permissions |

- **Two separate actions.** «عرض الكل» sets `=all`. «العودة إلى سياق العمل» removes the param. Clearing a chip means «الكل» where "all" is supported, and "back to inherit" otherwise, and it is labelled accordingly.
- **Fallbacks are never explicit.** A page's automatic fallback is never written to the URL and never counts as an explicit choice (`source: 'fallback'`).
- **Ignoring the context on one page.** «تجاهل سياق العمل هنا» sets `ctx=off` for this page visit. The global context does not change.

### 3.3 Precedence, per field

```
resolve(field):
  URL field=<value>  → explicit value (validated per 3.5)
  URL field=all      → explicit all
  ctx=off or paused  → page fallback
  screen doesn't support field → ignored ("غير مطبَّق هنا")
  global unset       → page fallback
  global invalid / unauthorized → BLOCKED: no fallback, the user must choose
  global incompatible with an explicit parent on this page → page fallback + notice
  else               → inherited global value
```

- **Unset and invalid are handled differently.** A saved site that is no longer available never falls back to the first site or to «الكل». Falling back would silently switch or broaden the scope.
  - Required fields show a notice and fire no data query.
  - Optional fields offer «اختيار» or «عرض الكل».

### 3.4 Lifetime across navigation, reload and back/forward (Settled)

- **Where page overrides live.** Explicit page selections live in the URL of the current visit's history entry.
- **Filter changes replace, never push (D-5).** Every change to a context field or other page filter is written with `setSearchParams(…, { replace: true })`, so it rewrites the current visit's URL instead of adding a history entry.
  - **Back returns to the previous navigation entry**, meaning the previous screen or visit. It never undoes one filter at a time.
  - An old URL value never keeps overriding the user, because the user's change **is** the URL.
  - **Paging follows the same rule, which is a change.** `usePage` currently calls `setSearch(...)` without `{ replace: true }` (`api/query-plumbing.ts:112-128`), so every page turn pushes a history entry today. Switching it to replace is a shared-foundation change in WP-1 (§7.1, FB-2). It affects Back behaviour on every paged screen.
- **Only real navigation pushes a history entry.** That means the sidebar, menus, screen search, and links that open another screen or record, such as E-1 → E-2.
- **Sidebar, menus and screen search open a screen fresh.** Every field inherits from the global context.
- **Browser back/forward restores each visit's local selections as they were last left**, because each visit's URL holds its final state.
- **Reload** keeps the URL overrides and re-reads the tab's context.
- **Existing deep links are preserved** (§2.6). Their params become explicit selections on arrival.
  - Screens that read them once today become two-way.
  - T-7 starts honouring the links it already receives.
  - Legacy aliases keep working: E-2's `?id` is accepted alongside the standard `?person`.
- **No share-link or snapshot feature** (Settled). A URL copied by hand carries only the explicit selections. The recipient's own context fills in the rest.

### 3.5 Validity and compatibility

| Check | Failure | Behaviour |
|---|---|---|
| Format (id, month) | invalid | dropped at restore, with a notice in the panel |
| Exists and is active (not archived; department open in the effective month) | invalid | blocked (§3.3); «لم يعد متاحاً» |
| Within the session's permissions and authorized scope | unauthorized | blocked; the server stays authoritative |
| Screen supports the dimension | unsupported | ignored; «غير مطبَّق في هذه الشاشة» |
| Compatible with an explicit parent on the page | incompatible | not applied; page fallback; notice «قسم سياق العمل لا يتبع الموقع المختار — لم يُطبَّق». **The global context is not modified** |
| Within the screen's window (for example P-1's months) | out of range | the screen's window includes it (module prerequisite, §7.2) |

Validation runs when the context is restored at tab start, after login, and whenever `/auth/me` refetches. It checks against the current permissions and the current entities (§5.6).

### 3.6 The employee dimension

- **It is independent of the org chain.** Placement is a set, so on list screens the employee and the org dimensions combine with AND. An empty result is explained and never auto-broadened.
- **The panel previews the employee's contracts in the effective month** (backend B-2). If the chosen site or department has none of them, it warns: «لا عقد لهذا الموظف في الموقع المختار خلال أيلول 2026». The user can still apply.
- **Person-keyed screens** (E-2, E-3, E-6, E-10, T-4, T-6, P-4, P-5, P-12) use the global employee **only when the URL has no person**. A record route is never substituted.
- **Contract pickers** (T-8, R-6 "one person", R-5 create, P-5 new request) preselect a contract only when **exactly one** of the employee's contracts matches the page scope.
- **Department grids** (T-1, T-2, T-3) highlight and scroll to the employee. The data and totals stay department-wide (INV-9).
- **Merged employees.** A merged-away employee resolves to the survivor, and the panel shows «دُمج في …».
- **Views are never switched automatically (D-7).** A screen with views, levels or tabs keeps the one it is on and applies only the dimensions relevant to that view. Examples are T-14's department/employee level, P-4's per-contract/assembled tabs, and T-1's density.
  - On T-14's department level, the context's department applies and the employee does not. On the employee level, the reverse holds.
  - A value that is not relevant to the current view is listed in the context bar as «غير مطبَّق في هذا العرض».

### 3.7 Month semantics per time shape

| Time shape | How a global month applies |
|---|---|
| Calendar month | directly |
| Day (T-2, T-6, T-9, C-1) | **Fallback only (D-6):** today when the month is the current month, otherwise the first day of the month. An explicitly selected or deep-linked date (URL `date=`, C-1 `?date`) is never overridden. The remembered day (`useRememberedDay`) is used only when no global month applies |
| Week (T-3) | the week containing the derived day |
| Year (A-8, R-5) | the month's year, with the month highlighted |
| Accounting period (P-1, P-2, P-11) | with the department, preselect **only on an exact match** |
| Free-date cycle | **never selects a cycle.** At most it lists the cycles that overlap the month |
| Range: B-4 | `to = month`, `from = month − 11` |
| Range: RP-4, T-5, A-17 | the month's bounds (T-5 is labelled «تاريخ الاستيراد») |
| As-of date (E-2, E-3, P-5, E-10, A-5, A-16) | **not applied**, because as-of dates feed write defaults such as `valid_from` |
| Settlement month (P-10, P-12) | directly on P-12. On P-10 only after CH-1 (§8.2), which defines an instruction's month as its settlement's `period_ref` |

### 3.8 Write-operation safety rules

- **W-1. Filtering and targeting are different things.** A write's target is always visible. It is confirmed before execution whenever any part of it came from the context or from a fallback.
- **W-2. No silent first-row targets.** These start empty until the user picks explicitly or an exact-match context preselect applies:
  - P-2, P-11, R-6, R-9
  - the T-5 upload site, E-8
  - the A-12, A-14 and A-16 selections
  - the P-6, P-7 and P-9 new-record person
- **W-3. `ScopeConfirm`.** One shared dialog names the target and marks inherited parts «من سياق العمل». It is used for:
  - P-2 run, P-11 close, P-10 file
  - T-1 paste/suggest, T-2 sign, T-10 sign, T-5 upload
  - R-6 flip, R-9 import
  - C-1/C-2 batch
  - B-1 run, B-2 issue, B-4 compute
  - E-8 batch
- **W-4. Snapshot on open.** A dialog, form or preview captures its target when it opens and is never retargeted afterwards.
- **W-5. Dirty guard.** A screen with unsaved edits, an open write dialog or a pending selection registers `useContextChangeGuard(dirty)`. The panel then refuses to apply («لديك تعديلات غير محفوظة…»).
- **W-6. The server's truth wins over the screen's claim.** P-10 does not inherit the month until CH-1 is approved and landed (§8.2). Until then P-10 shows a callout saying the file covers every unfiled instruction of the channel.
- **W-7. Security writes never inherit.** This covers A-13 grants, A-18 invites and delegations, and A-10 rule targeting.
  - **A-18's invitation form requires an explicit client selection (D-9).** The client field starts empty, not on the context client and not on the first client. The form cannot be submitted until a client is chosen.

### 3.9 Exports, totals and reports

- **Totals are server totals over the effective filters.** A context dimension is never applied client-side to a paged list. Where the param is missing, the screen waits for the backend item (**F\*** in §6).
- **Every export and print states its effective scope.**
- **A panel that is deliberately wider says so in its title.** Examples: A-12's blocking counts and A-19's SLA tables.

---

## 4. User experience

### 4.1 The Work Context control in the shell

- **Placement.** It is always visible in the TopBar's menu row, on the leading edge in RTL.
- **The summary chip:**
  - normally: `سياق العمل: مصفاة الزرقاء › الأمن · أيلول 2026 (الحالي) · أحمد س. ✎`
  - nothing set: `غير محدد`
  - paused: a muted chip with `▶`
  - invalid: an amber chip with `!`
- **The panel** is a popover about 420 px wide. It has four sections:
  - **الجهة**: the client → site → department cascade (`SearchSelect`)
  - **الشهر**: «الشهر الحالي | شهر محدد»
  - **الموظف**: `PersonPicker`, narrowed by the site if one is set
  - the employee's placements in the month
- **Only the dimensions the session may use are shown** (§3.1). A missing dimension is simply absent, with no disabled control or "no permission" message.
- **Changes are staged** and applied together with «تطبيق». The footer has «إيقاف مؤقت / استئناف», «مسح الكل» and «إلغاء».
- **An accessible button, with no shortcut for now (D-10, shortcut deferred).**
  - The chip is a real `<button>` with `aria-haspopup="dialog"`, `aria-expanded`, and an `aria-label` that reads the full summary («سياق العمل: …، تعديل»). Its visible label is text plus an icon, so it is not colour-dependent.
  - Opening the panel moves focus to its first control. `Esc` and «إلغاء» close it and return focus to the button.
  - Tab order runs through the panel in RTL order. The panel is announced as a labelled dialog region.
  - Hit targets are at least 24 px, and the chip is reachable on touch devices.
- **Narrow viewports:** the StatusBar mirrors the summary.

### 4.2 The page context bar

`<ContextBar>` sits in `Page`'s `toolbar` slot as one compact line.

- **Chips show where each value came from:**
  - «سياق» (inherited)
  - plain (explicit)
  - «الكل»
  - «افتراضي الشاشة» (fallback)
- **Global dimensions the screen ignores** collapse into one muted token, «غير مطبَّق: …», shown only when the context actually sets them.
- **Blocked or incompatible fields** get an amber chip and a short notice.
- **The overflow menu (⋯)** holds «العودة إلى سياق العمل» (clear this visit's overrides) and «تجاهل سياق العمل هنا» / «تطبيق سياق العمل هنا».
- **The page's own pickers are the controls**, decorated with the source marker, so the visible controls always equal what the data used. Where a screen has no picker for a dimension it applies, it shows a read-only chip.
- **No repeated warnings.** Screens that use nothing render no bar, only the token when a context is set.

### 4.3 Empty results

- **The notice names the scope:** «لا توجد نتائج ضمن النطاق الحالي: …».
- **Actions:** one «إزالة …» per active restriction, plus «العودة إلى سياق العمل» when the page has overrides.
- **The page never broadens automatically.**

### 4.4 Sessions with narrower capabilities

Everything below is derived from §3.1's permission rules and needs no realm-specific code. Realm appears only where the server itself distinguishes it.

- **External client representatives** can read their own client's departments through `portals.client.view` and hold no org or person read codes. They see department (from `/portal/client/departments`) and month. Their client name is shown read-only.
- **Self-service employees** hold no org or person read codes, so they see month only. **The month-only control is included (D-8).** It drives S-1's shared month, which today is `useState(currentPeriod())` (`S01EmployeePortal.tsx:172`).
- **Provisioned tablets** (T-10/T-11) show a read-only «الجهاز: <site>» chip. The context never changes the device site.

### 4.5 Copy

The copy uses these terms: «سياق العمل», «من سياق العمل», «الكل», «افتراضي الشاشة», «غير مطبَّق في هذه الشاشة», «لم يعد متاحاً».

It follows the end-user vocabulary in `docs/end-user-training`, with no internal ids in the copy.

---

## 5. Architecture

### 5.1 Frontend modules (new)

```
app/src/context/
  work-context.ts          # types, zod schema, version
  storage.ts               # user-scoped browser storage helper (tab + per-user seed)
  store.ts                 # per-tab store; useSyncExternalStore
  availability.ts          # dimensions available to this session (permissions + scopes)
  resolve.ts               # the ONE per-field resolver (pure, table-tested)
  url.ts                   # param codec: client/site/department/month/person, '=all', ctx=off, legacy aliases
  catalogue.ts             # validation: existence, archived/closed, scope membership, compatibility
  useScreenContext.ts      # page hook: spec + fallbacks → effective fields + setters
  adapters.ts              # typed helpers: effective fields → a hook's own params
  ContextControl.tsx       # shell chip + panel
  ContextBar.tsx           # page toolbar decoration
  ScopeConfirm.tsx         # W-3
  useContextChangeGuard.ts # W-5
```

### 5.2 Registry spec

`ScreenDef` gets a required `context` spec, kept in `nav/screen-context.ts` keyed by screen id:

```ts
type DimSpec =
  | { use: 'none' }
  | { use: 'excluded'; why: string }
  | { use: 'filter' | 'select' | 'record' | 'derive' | 'highlight' | 'formDefault';
      allowAll: boolean; required: boolean; params?: string[]; note?: string }
type ContextSpec = {
  client: DimSpec; site: DimSpec; department: DimSpec; month: DimSpec; employee: DimSpec
  status: 'integrated' | 'pending' | 'blocked-by-dependency'
  dependency?: string            // e.g. 'issues/p7-w3 merged', 'reporting API'
  pageNamespaces?: string[]      // usePage namespaces to reset on scope change
}
```

- **Placeholder and disconnected screens get their target spec now**, with `status: 'blocked-by-dependency'` and a named `dependency` (§6.9).
- **A screen reaches `integrated` only** when it is connected to real data and its screen spec passes.

### 5.3 The page hook

```ts
const ctx = useScreenContext(screen, {
  site:       { fallback: () => sites[0]?.id },
  department: { fallback: () => departments[0]?.id, parent: 'site' },
  month:      { fallback: currentPeriod },
})
ctx.site  // { value, source: 'url'|'global'|'fallback'|'all', status: 'ok'|'blocked'|'incompatible'|'pending', label }
ctx.set('site', id) / ctx.setAll('site') / ctx.inherit('site') / ctx.ignoreGlobal()
ctx.scopeKey  // stable string of the effective fields
```

- **Resolution is synchronous** from the URL and the tab store, so the first request already uses the right values.
- **Validation is asynchronous.** While it is `pending`, reads may proceed because the server enforces scope, but writes stay disabled until the field is `ok`. `blocked` disables the reads.
- **`useSiteDepartmentScope` becomes a thin wrapper** over `useScreenContext` and is then retired.

### 5.4 Adapters, never injection

- **Each screen maps effective fields to its hook's own param names.** For example, `site` becomes `site` on `/review-queue` but `site_id` on `/identity/unresolved-badges`.
- **No request interception.** A key-set test per hook guards the strict schemas.

### 5.5 Query keys, races, paging and stale selections

- **Query keys already carry the params**, so every key contains the effective values.
- **No stale rows.** `keepPreviousWithin(ctx.scopeKey, …)` never shows the previous scope's rows (`query-plumbing.ts:47-68`).
- **Paging and selections reset on scope change.** A `scopeKey` change resets every `pageNamespaces` entry and clears row selections and drawers. Record ids taken from the URL are kept.
- **Races.** TanStack drops superseded keys. Mutations snapshot their target (W-4).

### 5.6 Persistence (Settled)

- **Tab context.** `sessionStorage['tajwal.wc.v1']` holds `{ userId, legalEntityId, fields, paused, labels, savedAt }`.
  - Each tab is independent and is never synced live (there is no `storage` listener), so two tabs can compare two sites or two months.
- **Per-user saved preference.** `localStorage['tajwal.wc.v1.<userId>']` holds the last context this user applied in this browser.
  - A new tab starts from it.
  - «تطبيق» writes both the tab context and the preference.
- **Account isolation.**
  - Every read checks `userId === me.user.id` and ignores a mismatch.
  - One user's preference is never read for another.
  - The `remembered-choice` keys move onto the same user-scoped helper (FB-1, §7.1).
- **Logout** clears the tab's active context and keeps that user's saved preference.
- **Restore and revalidation.** On restore (new tab, reload, login), every saved value is revalidated against the current permissions, scopes and entities.
  - An invalid or unauthorized value is kept but marked «لم يعد متاحاً». It is never silently replaced and never broadened.
  - `current` month needs no refresh.
- **Offline.** Everything is local, so T-10 validates the department against its cached slice, not the live catalogues.
- **No cross-device sync for now.** It would need B-10.

### 5.7 Catalogue and scope validation

- **One cached catalogue query per readable level**, as permitted by §3.1, feeds both the panel and validation.
- **Intersection with authorized scope happens client-side.** No new endpoint is added and no access is widened.

---

## 6. Screen coverage matrix

**Legend.**

- **F** — server filter via an existing param.
- **F\*** — server filter after a backend item (§10).
- **S** — seeds a required single-value selector.
- **R** — record fallback, used only when the URL has no record id.
- **P** — preselect or narrow a small option list, client-side.
- **H** — highlight only.
- **D** — derived (§3.7).
- **W** — visible default in a create/write form.
- **X** — excluded, with a reason.
- **—** — not applicable.

Columns: C/S/D/M/E = client / site / department / month / employee.

- **Prereq** = a module prerequisite (§7.2).
- **Dep** = a dependency outside this feature (§6.9).
- **WP** = work package (§9).

Each dimension is shown to a session only if §3.1 allows it. A cell never overrides permissions.

### 6.1 Shell and non-screen surfaces

| Surface | Integration | WP |
|---|---|---|
| TopBar / StatusBar | Host `ContextControl`; the StatusBar mirrors it on narrow viewports | 1 |
| Home `/` | Context card; filters nothing | 8 |
| Login | Restores and revalidates the saved preference after `/auth/me`; no control on the login form | 1 |
| AcceptInvitation | Outside the shell; no control | 1 |

### 6.2 Admin (A-1 … A-20)

| Screen | C | S | D | M | E | Integration | Special / write safety | Prereq | Code | WP |
|---|---|---|---|---|---|---|---|---|---|---|
| A-1 العملاء والعقود | P | — | — | X | — | Preselect the client in the list, paging to it | X month: "current version" means today; archived client → notice | — | `A01Clients.tsx:297-311` | 7 |
| A-2 المواقع والأقسام | F | P | P | — | — | `/sites?client=`; preselect site; open department drawer | New-site client = W | — | `A02Sites.tsx:76-117,173` | 7 |
| A-3 حزم العمل | F | — | — | — | — | Seed `clientFilter` | Create client = W | — | `A03WorkPackages.tsx:113,130,177` | 7 |
| A-4 قوائم الأسعار | S | — | — | D | — | Seed client; month → version live in the month (`as_of`) | Writes target the explicit list | — | `A04PriceLists.tsx:102-131` | 7 |
| A-5 المسميات الوظيفية | — | — | — | X | — | none | X: as-of feeds the rate `valid_from` | — | `A05JobTitles.tsx:89,201` | 7 |
| A-6 القوائم المرجعية | — | — | — | — | — | none | — | — | `A06Lookups.tsx` | 7 |
| A-7 أنواع الإجازات | — | — | — | — | — | none | — | — | `A07LeaveTypes.tsx` | 7 |
| A-8 تقويم العطل | P | — | — | D | — | Month → year + highlight; client narrows the recognition columns only | Holiday rows are entity-wide | — | `A08Holidays.tsx:270-327` | 7 |
| A-9 مجموعات القواعد | — | — | — | — | — | none | — | — | `A09RuleSets.tsx` | 7 |
| A-10 محرّر القواعد | X | X | X | — | X | Record route `?set&rule&param` wins | Excluded: targeting must never be prefilled | — | `A10RuleEditor.tsx:72-100` | 7 |
| A-11 بروفايلات المواقع | — | — | — | — | — | none | — | — | `A11SiteProfiles.tsx` | 7 |
| A-12 اكتمال الإعدادات | H | H | H | F | — | Month → check `period`; org highlights cohort rows | Blocking counts stay rule-set-wide | — | `A12Completeness.tsx:125-251` | 7 |
| A-13 المستخدمون والأدوار | F\* | F\* | F\* | — | — | "Users whose scope touches X" (B-11) | W-7: grants never inherit | — | `A13Users.tsx:109-156` | 7 |
| A-14 سلاسل الاعتماد | F | F | F | — | — | `scope_kind/scope_ref` + governing chain via `/approval-chains/resolve` | W-2 on the edit/fork target | — | `A14ApprovalChains.tsx:85-188` | 7 |
| A-15 أجهزة البصمة | P | F | — | — | — | Seed `siteFilter`; pass `site_id` to unresolved badges | Create-dialog site = W | — | `A15Devices.tsx:96-176` | 7 |
| A-16 التاغات | — | — | P | X | F | Employee / department → `subject_ref` for matching tag kinds | X: as-of feeds the membership `from` | — | `A16Tags.tsx:56-307` | 7 |
| A-17 تفويضات الإضافي | — | F | F | F | F | `site`, `department`, `period`; `person` on unauthorised; `scope_kind=person_*` on the list | Person filter misses contract/department-scoped rows → label it; the create form is not used as a W target | PR-A1 | `A17OtAuthorisations.tsx:83-153` | 7 |
| A-18 المستخدمون الخارجيون | F | F | F | — | — | Client → `/users/external`; delegations → `scope` | Invite client: explicit selection required, never inherited (D-9, W-7) | PR-A2 | `A18ExternalUsers.tsx:109-190` | 7 |
| A-19 مدد الطوابير | — | F | F | — | — | Overdue panel → `/review-queue?site&department` | Panel title changes when narrowed | — | `A19QueueSlas.tsx:66` | 7 |
| A-20 مصفوفة التنقّل | P | H | — | — | — | `?site=` narrowing / highlight; client narrows the axes | — | PR-A3 | `A20TravelMatrix.tsx:54-130` | 7 |

### 6.3 Employees (E-1 … E-10)

| Screen | C | S | D | M | E | Integration | Special / write safety | Prereq | Code | WP |
|---|---|---|---|---|---|---|---|---|---|---|
| E-1 سجل الموظفين | F\* | F | F\* | F\* | — | `site` now; `client`, `department`, `period` (B-1); filters in the URL so Back from E-2 restores them | — | — | `E01EmployeeList.tsx:72-114` | 5 |
| E-2 ملف الموظف | — | — | — | X | R | Standard `?person` (legacy `?id` accepted); global employee as fallback | X: as-of = today feeds `valid_from`; merged → survivor | PR-E1 | `E02EmployeeFile.tsx:101-117,585` | 5 |
| E-3 العقود المتعددة | W | W | W | X | R | Global employee as fallback; add-contract form site/department = W (compatible only) | Resolved person shown prominently | PR-E1 | `E03ContractLinking.tsx:111-266` | 5 |
| E-4 معرّفات البصمة | — | F | — | — | R | Site → `site_id`, **except in badge-focus mode** (URL wins); employee → chains panel | Never seeds the map-dialog candidate | — | `E04IdMapping.tsx:170-213` | 5 |
| E-5 دمج المكرّرات | — | — | — | — | F\* | `person` on merge candidates (B-1) | Merge targets always explicit | — | `E05DuplicateMerge.tsx:93-118` | 5 |
| E-6 الحساب المالي | — | — | — | — | R | Global employee as fallback + a PersonPicker | — | — | `E06FinancialAccount.tsx:54,162` | 5 |
| E-7 التسجيل الميداني | — | F/W | — | — | — | Queue → `site_id`; capture-form site = W | Touch: the prefilled site must be prominent | — | `E07FieldOnboarding.tsx:143,205,243` | 5 |
| E-8 كشف المباشرات | P | W | W | X | — | Client narrows sites; batch header site/department = W | `ScopeConfirm`; X month (the start is a day) | PR-E2 (department only) | `E08Mobilization.tsx:177-320` | 5 |
| E-9 الأرصدة الافتتاحية | P | P | — | — | — | Target spec only | Dep-1 (mock) | — | `E09OpeningBalances.tsx:13` | 5 (dep) |
| E-10 نهاية الخدمة | — | — | — | X | R | Accept `?person`; global employee as fallback | X: termination date is a write input | PR-E3 | `E10EndOfService.tsx:41,73-104` | 5 |

### 6.4 Roster (R-1 … R-11)

| Screen | C | S | D | M | E | Integration | Special / write safety | Prereq | Code | WP |
|---|---|---|---|---|---|---|---|---|---|---|
| R-1 أنواع الشفتات | — | F\* | — | — | — | `site` + `include_global` (B-4) | Create site = W | — | `R01ShiftTypes.tsx:151-200` | 4 |
| R-2 تعريفات الدورات | — | F | F | — | — | Site/department list filters (may-use semantics); `?cycle` two-way | Create «النطاق» never prefilled (Q-28) | — | `R02Cycles.tsx:238-410` | 4 |
| R-3 سجل الأنماط | — | F | F | F | F | Month fills the empty state; department; person; URL two-way | Duplicates + `department` (B-4) | — | `R03Patterns.tsx:237-333` | 4 |
| R-4 الخطة السنوية | — | F | F | D | — | Site/department narrow the plan picker; month → plans overlapping the year + month group | — | PR-R1 | `R04YearlyPlan.tsx:53-159` | 4 |
| R-5 خط زمن الإسنادات | F\* | F\* | F | F | F | `department`, `person`; `client`, `site` (B-4); month with a free year | Create person = W | PR-R2 | `R05AssignmentTimeline.tsx:61-485` | 4 |
| R-6 قلب الروستر | P | S | S | X | S | Seeds replace the first-option fallbacks (exact match); history → `scope_kind/scope_ref/period` | **`ScopeConfirm`**; X month (effective date is a day) | PR-R3 | `R06Flip.tsx:84-275` | 4 |
| R-7 عرض المطلوب | F | F | F | F | F | Direct | An inherited department implies its site | — | `R07Matloub.tsx:206-400` | 4 |
| R-8 الأشهر الخاصة | F\* | F\* | F\* | F\* | — | Hierarchical scope + month overlap (B-4) | Exact-scope filtering would hide higher-level windows | — | `R08SpecialMonths.tsx:124-241` | 4 |
| R-9 إعلان روستر العميل | S | S | S | S | — | Seeds replace the firsts; month wins over "latest declared" | **`ScopeConfirm`**; keep the stale-preview guard | PR-R3 | `R09ClientDeclaration.tsx:103-266` | 4 |
| R-10 فروقات الروستر | S | F | F | F | — | Client seed replaces the first; no «الكل» for client | — | — | `R10Variance.tsx:61-129` | 4 |
| R-11 أيام الانتقال | F\* | F\* | F | F | F\* | `department`; `client/site/person` (B-4) | — | — | `R11TransitionDays.tsx:63-72` | 4 |

### 6.5 Attendance (T-1 … T-15)

| Screen | C | S | D | M | E | Integration | Special / write safety | Prereq | Code | WP |
|---|---|---|---|---|---|---|---|---|---|---|
| T-1 الشبكة الشهرية | P | S | S | F | H | Via `useScreenContext` | **`ScopeConfirm`** on paste/suggest | — | `T01MonthlyGrid.tsx:381-835` | 3 |
| T-2 الكشف اليومي | P | S | S | D | H | Derived day; site/department seeds | **`ScopeConfirm`** on sign-off | — | `T02DailySheet.tsx:114-504` | 3 |
| T-3 الكشف الأسبوعي | P | S | S | D | H | Week of the derived day | — | PR-T1 | `T03WeeklySheet.tsx:118-435` | 3 |
| T-4 شهر الموظف | — | X | X | F | R | `?person` + global fallback; month | X org: the screen shows cross-site contracts by design | — | `T04EmployeeMonth.tsx:92-151` | 3 |
| T-5 استيراد البصمة | — | F | — | D | — | `site`; month → import `from/to` | Upload site = W + `ScopeConfirm` | — | `T05ImportConsole.tsx:140-321` | 3 |
| T-6 فاحص البصمات | — | F | — | D | R | Employee replaces the first-person fallback; `site` on persons + unresolved | Hint: device-only uploads are invisible under a site filter | — | `T06PunchInspector.tsx:94-203` | 3 |
| T-7 تحت التحقق | P | F | F | — | F\* | `site`, `department`; `person` (B-5); honour inbound `?kind/?item/?queue_item_id` | Actions target explicit rows | PR-T2 | `T07ReviewQueues.tsx:134-462` | 3 |
| T-8 التعديلات | P | S | S | F | P | Contract preselect only if exactly one matches | Day stays explicit | — | `T08Adjustments.tsx:86-292` | 3 |
| T-9 الكشف الموقَّع | P | F | F | D | — | `site`, `department` on `/daily-sheets`; derived day | Print states the scope | PR-T1 | `T09SignedSheet.tsx:52,114-219` | 3 |
| T-10 الالتقاط دون اتصال | — | X | P | — | — | Department only if in the cached slice | X site: device-provisioned; `ScopeConfirm` on sign; offline read | — | `T10OfflineCapture.tsx:117-476` | 3 |
| T-11 حالة المزامنة | — | X | — | — | — | **Excluded**; «الجهاز» chip | Wiring would re-provision the tablet | — | `T11SyncStatus.tsx:345-360` | 3 |
| T-12 صحة الأجهزة | P | F | — | — | — | `site` | — | PR-T3 | `T12DeviceHealth.tsx:92-228` | 3 |
| T-13 تعارض الروستر | P | F | F | F | F | Add `person` (API ready) | — | — | `T13RosterMismatch.tsx:53-171` | 3 |
| T-14 الروستر مقابل الفعلي | P | F | F | F | F | Keep the current level; apply only that level's dimension (department or employee); never switch level (D-7) | Exactly one of department/person per request | — | `T14RosterVsActual.tsx:156-254` | 3 |
| T-15 قوالب الاستيراد | — | — | — | — | — | none | — | — | `T15ImportTemplates.tsx` | 3 |

### 6.6 Payroll (P-1 … P-13)

| Screen | C | S | D | M | E | Integration | Special / write safety | Prereq | Code | WP |
|---|---|---|---|---|---|---|---|---|---|---|
| P-1 لوحة الدورة | F\* | F | F\* | D | — | `site`; month anchors the window; `client`/`department` (B-6); stats → `department_id` | T-7 link carries department/month | PR-P1 | `P01CycleDashboard.tsx:84-255` | 6 |
| P-2 تشغيل الرواتب | F\* | F | P | D | — | Picker narrowed by site; exact-match department × month preselect; never a cycle; runs → `period/cycle` | **W-2 + `ScopeConfirm`** | PR-P1, PR-P2 | `P02PayrollRun.tsx:166-449` | 6 |
| P-3 مقارنة الإصدارات | F\* | F\* | F\* | F | P | `period` on runs; labels with month/department; org (B-6) | — | — | `P03VersionDiff.tsx:49-176` | 6 |
| P-4 قسيمة الراتب | — | P | — | F | R | Employee fallback; month; site narrows the picker | URL → global → remembered → current | — | `P04Payslip.tsx:231-336` | 6 |
| P-5 الإجازات والأرصدة | F\* | F\* | F\* | X | R | Employee fallback; optional worklist (B-6) | X: as-of feeds request dates | — | `P05Leave.tsx:248-476` | 6 |
| P-6 السلف | F\* | F\* | F\* | F\* | F | `person` now; `due_period` + org (B-6) | New-request person = W | — | `P06Advances.tsx:117-392` | 6 |
| P-7 التسويات | F\* | F\* | F\* | F | F | `person`, `period`; a real month picker | Create person/period = W | — | `P07Settlements.tsx:59-257` | 6 |
| P-8 الضمان الاجتماعي | F\* | F | F\* | F | F\* | `period`, `site`; `person/department/client` (B-6) | A multi-site person appears under each site | — | `P08SocialSecurity.tsx:54-240` | 6 |
| P-9 دورة التواريخ الحرة | — | — | — | D | W | Month → "cycles overlapping" list only | Never seeds declaration dates | PR-P3 | `P09FreeDateCycle.tsx:52-320` | 6 |
| P-10 الصرف | F\* | F\* | F\* | X until CH-1 | F\* | Month inherits **only after CH-1** (default = the selected month, «كل الأشهر» explicit); until then X with a callout | **W-6**; the pre-generation summary is part of CH-1 (§8.2) | PR-P4, CH-1 | `P10Disbursement.tsx:60-565` | 6 |
| P-11 إقفال الفترة | F\* | F | P | D | — | As P-2; exact-match preselect | **W-2 + `ScopeConfirm`** | PR-P1, PR-P2 | `P11Close.tsx:104-282` | 6 |
| P-12 تجميع التسوية | — | P | — | F | R | Employee fallback; month | `ScopeConfirm` names cycle vs month | — | `P12SettlementAssembly.tsx:54-216` | 6 |
| P-13 التحويلات الداخلية | F\* | F\* | F\* | F | F | Wire `period`, `person` (API ready) | Org = "either side" (B-6) | PR-P5 | `P13Transfers.tsx:82-267` | 6 |

### 6.7 Billing (B-1 … B-7): all Dep-2

| Screen | C | S | D | M | E | Target integration (on the connected pages) | Special / write safety | WP |
|---|---|---|---|---|---|---|---|---|
| B-1 بنود الفوترة | S→contract | F\* | F | F | F | Client → its contracts as of the month (preselect if exactly one); `department`, `person`, `period` | Run → `ScopeConfirm` | 9 (dep) |
| B-2 بنّاء الفواتير | S | — | — | F | — | Client + month seed the builder | Issue → `ScopeConfirm` | 9 (dep) |
| B-3 البنود غير العمالية | S→contract | — | — | F | — | Client → contract; month → usage | — | 9 (dep) |
| B-4 الربحية | F\* | — | F | D | — | `to = month`, `from = month−11`; `scope_kind=client` (B-7) | Compute → `ScopeConfirm` | 9 (dep) |
| B-5 كشف الفوترة | S | — | — | F | P | Direct | — | 9 (dep) |
| B-6 الإشعارات الدائنة | F\* | — | — | F\* | — | `client`, `period` on `/credit-notes` (B-7) | Explicit invoice targets | 9 (dep) |
| B-7 عروض الأسعار | F | — | — | — | — | `client` on the list; editor client = W | The page is not yet written on `main` (render test skips it deliberately, `app/test/render.test.tsx:29-35`) | 9 (dep) |

### 6.8 Portals, notifications and reports

| Screen | C | S | D | M | E | Integration | Special / write safety | Prereq | Code | WP |
|---|---|---|---|---|---|---|---|---|---|---|
| C-1 الكشف اليومي (عميل) | X | P | S | D | — | Department from the served list only; derived day; URL two-way (keeps `?department_id&date`) | Client is implicit (server-fixed); batch → `ScopeConfirm`; HP-1 | — | `C01ClientDaily.tsx:92-148` | 8 |
| C-2 الكشف الشهري (عميل) | X | P | S | F | H | Same; add URL support | Batch → `ScopeConfirm`; HP-1 | — | `C02ClientMonthly.tsx:93-150` | 8 |
| S-1 بوابة الموظف | X | X | X | F | X | Month only | Server self-scoped | — | `S01EmployeePortal.tsx:171-214` | 8 |
| N-1 الإشعارات | — | — | — | — | — | none; its links arrive as explicit selections | — | — | `N01Notifications.tsx:79-125` | 8 |
| RP-1 مصمّم التقارير | P | P | P | P | P | Target spec: seed template filters | Dep-3 | — | `RP1ReportDesigner.tsx` | 8 (dep) |
| RP-2 مشغّل التقارير | P | P | P | P | — | Target spec: per-template params | Dep-3 | — | `RP2ReportRunner.tsx:139-233` | 8 (dep) |
| RP-3 سجل الاستثناءات | P | P | P | P | P | Target spec | Dep-3 | — | `RP3Exceptions.tsx` | 8 (dep) |
| RP-4 مستكشف التدقيق | — | — | — | D | R | Month → `from/to`; employee → `entity_type=person&entity_id` fallback | An explicit entity wins | PR-X1 | `RP4AuditExplorer.tsx:117-186` | 8 |

### 6.9 Disconnected screens: dependencies (all remain in scope)

| Dep | Screens | Dependency | What this feature does now | "Integrated" only when |
|---|---|---|---|---|
| Dep-1 | E-9 | E-9 wired to a real opening-balance API (it imports `@tajwal/seed-data` today) | Target spec in the registry, `blocked-by-dependency` | Connected **and** its screen spec + context spec pass |
| Dep-2 | B-1..B-7 | `issues/p7-w3` merged (wired billing pages + `app/src/api/billing.ts`; B-7's page is scheduled there) | Target specs; integration written against the merged pages | Same |
| Dep-3 | RP-1, RP-2, RP-3 | A reporting API (none in `api/src` today) | Target specs | Same |

**This feature does not build these modules.** If a dependency lands after the rest of the feature, the screen stays an open item and the feature is **not** declared complete.

**Coverage count.** 84 routed screens plus 3 non-screen surfaces = 87. Every one has a spec:

- **64** integrate at least one dimension. That includes the 11 dependency-blocked screens listed in §6.9, which are counted by their target spec.
- **12** use none, on purpose:
  - **Declared none:** A-5, A-6, A-7, A-9, A-11, T-15, N-1.
  - **Excluded with a reason:** A-10, T-11.
  - **Non-screen surfaces:** Home, Login, AcceptInvitation.

---

## 7. Existing issues: classification

### 7.1 Shared-foundation blockers

Two existing behaviours block the shared foundation. Both are part of WP-1.

- **FB-1. Browser storage is not user-scoped.** The `remembered-choice` keys (`lib/remembered-choice.ts`) survive a user switch. They act as page fallbacks on T-2, T-6, T-8 and P-4, so the account-isolation guarantee in §5.6 cannot hold while they leak. The foundation's user-scoped storage helper replaces them.
- **FB-2. Paging pushes history entries.** `usePage` writes `page`/`limit` without `{ replace: true }` (`api/query-plumbing.ts:112-128`), so every page turn adds a Back step. D-5 requires filter and paging changes to replace the current visit's URL.
  - This is a one-place change in the shared hook.
  - It changes Back behaviour on every paged screen, so it lands in WP-1 with its own test and is not scattered across the modules.

Everything else the foundation needs is new work, not a fix: explicit-vs-fallback tracking, a single "all" encoding and the URL codec.

### 7.2 Prerequisites for specific module integrations

Each item is done **inside its module's work package**, before that screen's integration, and only to the extent the integration needs it. All of them are small.

| Id | Screen | Issue | Why it blocks integration |
|---|---|---|---|
| PR-A1 | A-17 | Site filter options come from seed ids (never match); the period is hard-coded `2026-08` | The site/month dimensions would pass through broken controls. **Only the filter options and the period are in scope; rebuilding the create form is not** (§7.3) |
| PR-A2 | A-18 | Two tabs share the bare `page` param | A scope change must reset exactly its own list's paging |
| PR-A3 | A-20 | Grid axes are seed sites (every cell "not evaluated") | Site highlight/narrowing needs real axes |
| PR-E1 | E-2, E-3 | No-person states: E-2 loads forever; E-3's create posts `/persons/undefined/…` | The employee fallback lives exactly in the no-person state, which must be a real «اختر موظفاً» state |
| PR-E2 | E-8 | `department_id` is always `null` | Only for the department W default; the site integration proceeds without it |
| PR-E3 | E-10 | Hard-coded date `2026-08-26`; no `?person` | Record fallback + a sensible default |
| PR-R1 | R-4 | Hard-coded start-date options | The month/year cannot apply to a fixed list |
| PR-R2 | R-5 | Timeline locked to the current year | A global month outside the year would be unreachable |
| PR-R3 | R-6, R-9 | First-option fallbacks feed write targets | W-2 is part of the integration |
| PR-T1 | T-3, T-9 | Hard-coded week/day | The derived day/week replaces them |
| PR-T2 | T-7 | Ignores inbound `?kind/?item/?queue_item_id` | Existing deep links must be preserved (§3.4) |
| PR-T3 | T-12 | Site options built from the response | A global site with no devices would be unselectable |
| PR-P1 | P-1, P-2, P-11 | Fixed 3-month window | A global month outside it is unreachable |
| PR-P2 | P-2, P-11 | `cells[0]` / `periods[0]` silent targets; P-11's month-string period id → 404 | W-2 and exact-match preselect depend on it |
| PR-P3 | P-9 | Hard-coded form dates | Keeps the month from being mistaken for cycle dates |
| PR-P4 | P-10 | Hard-coded month options | A real month picker is needed before any month (explicit or inherited) |
| PR-P5 | P-13 | Dead month select | The month dimension needs a working control |
| PR-X1 | RP-4 | Entity/actor pickers are seed data | The employee fallback needs real person ids |

### 7.3 Independent bugs (do not block the feature)

These are real, and they are recorded here so they are not lost. They are **not** part of this feature's scope or its completion criteria.

- **Client-side filters on non-context fields over paged lists:** A-2 «مغلقة», A-7 search/pager, A-8 archive, A-9 dry-run paging, A-13 and A-18 search, R-10 sort, R-11 rule, P-1 late, P-5 status, P-6 status, P-13 kind/search.
  - They matter only if the context would pass through them, and it never does (§3.9).
- **E-1 tag filter** compares a code to `tag_id` and always returns 0 rows (`E01EmployeeList.tsx:280` vs `search.ts:150`).
- **A-4** opens on the oldest contract version, and its version labels are indistinguishable.
- **A-17's create form** runs on seed data and posts a department label as `department_id`.
- **T-5** links to the non-existent `/attendance/review-queues` with a raw `<a>`.
- **S-1** trace needs `payroll.payslip.read`, which self-service lacks, so it 403s silently.
- **R-7's** transition-day lookup is capped at 500. The R-5 and R-9 comments about exact department matching have been stale since `8dbbdce`.
- **Home** shows hard-coded KPIs and the full screen catalogue to every realm. The TopBar KPIs are literals.
- **Placeholder actions:** T-1 «تصدير», T-12 alert rules / «إعلام الآن», A-11 «تطبيق على موقع».

---

## 8. Items separate from this feature

Both items were found by the audit, and neither depends on the Work Context. Each is scheduled, reviewed and tested on its own. Both are **specified, not implemented**.

| Item | Nature | Priority |
|---|---|---|
| HP-1 | **Confirmed authorization defect.** The API does not enforce a scope that the UI and PD-473 promise | High; a separate planned fix |
| CH-1 | **Proposed change to existing intended behaviour.** The payment file's entity-wide scope is documented as intentional; the owner's decision D-12 changes it | Independently reviewable change; not a bug fix |

### 8.1 HP-1: Client-portal sheet reads ignore the representative's data scope

- **Finding.**
  - `GET /portal/client/sheets/daily` and `/monthly` call `readSheet()` (`api/src/surfaces/portals/client-portal.service.ts:126-145`), which checks only `assertDepartmentInClient`, meaning the department's site belongs to the rep's client.
  - The rep's `data_scope` rows are **not** consulted there.
  - They **are** consulted for the picker list (`scopedDepartments()`, `:228-251`, PD-473).
  - So the UI narrows the choices, but the API does not enforce the same narrowing.
- **Reproduce** (api test, or a manual check on a dev DB):
  1. Seed one client with two departments, D1 and D2 (the same or different sites).
  2. Invite a rep for that client with a single `data_scope` row `department = D1`.
  3. As the rep, `GET /portal/client/departments` → only D1 (correct).
  4. As the rep, `GET /portal/client/sheets/daily?department_id=D2&date=<d>` → **200 with D2's sheet** (defect). Do the same for `/monthly?department_id=D2&period=<m>`.
- **Intended behaviour.**
  - The sheet reads apply the **same** dated data-scope predicate as `scopedDepartments()`: a `client` scope admits all of the client's departments, a `site` scope that site's departments, and a `department` scope that department. The existing client predicate stays first (PD-454/M5).
  - Outside the scope: **403 `PermissionDenied`**, audited as a denied read exactly like the foreign-client case (PD-459: `outcome: 'denied', reason: 'out_of_scope'`).
  - **Also audit the write paths that take a department from the rep:**
    - `POST /approvals/{station}/batch` (C-1/C-2 batch approve with `scope.department_id`);
    - the per-row act/reject.
  - The approval service checks role plus a data scope covering the subject (`approval.service.ts:283-312`). Confirm the batch path applies it to the batch scope; if not, the same fix applies there.
- **Verify.**
  - The repro returns 403 for D2 and 200 for D1.
  - A `site`-scoped rep gets all departments of that site and none of the other site.
  - A `client`-scoped rep is unchanged.
  - A withdrawn or expired scope row no longer admits.
  - Audit rows exist for the denied reads.
- **Regression coverage.**
  - Extend `api/test/gates/p6/portal-scope-predicate.spec.ts`, whose header lists the predicate cases, with:
    - (a) a department-scoped rep denied a sibling department of the same client;
    - (b) a site-scoped rep;
    - (c) an expired scope;
    - (d) a batch approve outside the scope.
  - Keep `portal-read-audited.spec.ts` green, and add the denied-read audit assertion for case (a).
  - App side: none needed. C-1/C-2 already pick from the served list.

### 8.2 CH-1: Payment-file scope follows the selected month (proposed change, D-12)

**Classification.** This is a change to intended behaviour, not a confirmed pre-existing bug.

- The file service states its current design explicitly: "`scope` is RECORDED on the file (`scope_ref`) and never narrows the instruction set" (`api/src/money/disbursement/file.service.ts:28-37`). The held list documents the same thing (`suspense.service.ts:38-40`).
- The problem is that P-10 shows a month-filtered list, while generation files every normal, unfiled instruction of the channel. The owner has decided (D-12) that the file should follow the selected month by default.
- CH-1 is its own change set, with its own contract change, specs and review. It does not ride along with any Work Context package.

**Current behaviour (for the record).**
- `GET /payments?scope=` filters on `settlement.period_ref` (`instruction.service.ts:176-195`).
- `POST /payments/files {scope, channel}` files every `status='normal' AND payment_file_id IS NULL` instruction of the channel in the caller's legal entity (`normalInstructions()`, `file.service.ts:258-275`), and records `scope` as `scope_ref`.
- `GET /payments/held?scope=` ignores `scope`.
- P-10's month options are hard-coded (PR-P4).

**Which month an instruction belongs to (precise definition).**

An instruction's month is **its settlement's `period_ref`** (`payment_instruction.settlement_id → settlement.period_ref`, `CHAR(7)` `yyyy-MM`, `0510_settlement_and_payment.sql:49-50`). That column is set once, when the settlement is assembled (`settlement.service.ts:75-89`):

- **Monthly settlement** (no pay cycle): the payroll month requested at assembly, `input.period`. That is the month whose payslips are being paid.
- **Free-date-cycle settlement:** the month of the cycle's `period_end`, or of `period_start` when the cycle is open-ended, taken as a business date in Asia/Amman (`businessDate(cycle.period_end ?? cycle.period_start)`).

It is **not** any of these: the instruction's creation time, `settled_at`, the file's generation date or the bank value date.

This is the same column P-10's list already filters on, so the list and the file use one definition. A settlement that is superseded and re-settled keeps its `period_ref`.

**Intended behaviour.**
1. **Scope values.** A scope is either a month `yyyy-MM` (the default) or the explicit token `all` («كل الأشهر»).
   - P-10 opens on the month from the Work Context once integrated, and otherwise on the current business month. The hard-coded options are replaced (PR-P4).
   - «كل الأشهر» is a deliberate choice the user makes, never a fallback.
2. **Authorized scope.** Both scopes stay inside the caller's authorized data: today that is the caller's legal entity through `scoped()`.
   - If payroll reads gain finer data scopes later, the same predicate applies to the summary and to generation.
   - «كل الأشهر» never crosses the authorized scope.
3. **Pre-generation summary.** A new read, `POST /payments/files/preview {scope, channel}` (or `GET` with the same params), returns:
   - the scope, with its Arabic label: «أيلول 2026» or «كل الأشهر»
   - the channel
   - the **instruction count**, the **total** (Money, 2 dp, INV-9) and, for `all`, a per-month breakdown
   - the count and total of **held (موقف)** instructions in the same scope that are **excluded** (INV-13), for information
   - a `preview_hash` over the ordered instruction ids

   P-10 shows this summary in its confirmation («توليد ملف الدفع: أيلول 2026 · تحويل بنكي · 142 تعليمة · 58,310.25 د.أ»), using `ScopeConfirm` (W-3).
4. **Generation enforces the same scope.** `POST /payments/files {scope, channel, preview_hash}` selects exactly the summary's set: `normal`, unfiled, of the channel, in the authorized scope, and `settlement.period_ref = scope` unless the scope is `all`.
   - If the set changed since the preview (the hash differs), the request is refused with a 409 and the user re-previews. This mirrors the E-8 mobilisation `preview_hash` pattern.
   - `scope_ref` records the real scope (`yyyy-MM` or `all`).
   - The file's `instruction_count` and `total` equal the summary.
5. **Held list.** `GET /payments/held?scope=` honours the same scope definition.
6. **Unchanged:** held instructions are excluded by construction (INV-13, `payment_instruction_filed_is_normal`); recall (PD-379); and the sha256 evidence on files.

**Reproduce (the current behaviour this changes).**
1. Settle instructions for the same channel in two months, M1 and M2, and leave them unfiled.
2. On P-10, choose M1. The list shows only M1.
3. Generate. The file's count and total include M1 **and** M2, while `scope_ref` says M1.

**Verify (after CH-1).**
- **Month scope:**
  - The M1 preview shows M1 only; generating files M1 only; M2 stays unfiled; `scope_ref = M1`.
  - The count and total equal the preview.
- **«كل الأشهر»:**
  - The preview shows M1 + M2 with a per-month breakdown, and the file contains both with `scope_ref = all`.
- **Cycle settlement:** its instructions appear under the month of the cycle's end, and nowhere else.
- **Stale preview:** a new settlement between preview and generate gives a 409, and no file is written.
- **Held instructions:** they appear in the preview's excluded figures, never in the file, and the held list agrees with the scope.
- **Other legal entities:** their instructions never appear in either scope.

**Regression coverage (independently reviewable).**
- A new `api/test/gates/p5/payment-file-scope.spec.ts` covers:
  - (a) the two-month repro under the month scope;
  - (b) `all`;
  - (c) a free-date-cycle settlement's month;
  - (d) the stale `preview_hash` 409;
  - (e) held instructions excluded and reported;
  - (f) legal-entity isolation;
  - (g) `scope_ref` truthfulness.
- Keep these green: `payment-file-recall.spec.ts`, `invariants/inv-13.spec.ts`, `cases/i/i3-mawqoof-actually-holds.spec.ts` and the P-10 gate item (phase-5 `gate.md` §8).
- Contracts: `createPaymentFileSchema` gains `preview_hash`, a new preview schema is added, and the `scope` rule becomes `yyyy-MM | 'all'` (`packages/contracts/src/payroll/payments.ts:23-97`).
- App: `p10.spec.tsx` covers:
  - the month picker replacing the hard-coded options;
  - the confirmation showing the preview's real scope, count and total;
  - «كل الأشهر» as an explicit option;
  - the 409 re-preview path.
- A DECISIONS entry records the change in intended behaviour, citing D-12 and superseding the file-service header's statement.

**Link to this feature.** P-10's month dimension stays **X** with the W-6 callout until CH-1 is approved and landed. After that it inherits like any month field, and the pre-generation summary is the write confirmation.

## 9. Work packages

Every applicable screen stays in scope. The packages sequence the work; they do not narrow it.

- **WP-1: Foundation (includes FB-1).**
  - The `context/` modules (§5.1), `availability.ts` driven by permissions and scopes, and the registry specs for **all 87 surfaces**, each with a status.
  - The completeness test, `ContextControl`, `ContextBar`, `ScopeConfirm`, `useContextChangeGuard` and the context-aware `EmptyState`.
  - Persistence, restore/revalidation and logout handling (§5.6). The user-scoped storage helper, with `remembered-choice` migrated onto it.
  - *Exit:* the resolver and availability tests pass (§11.2); the shell works for staff, external and self-service sessions; no screen changes behaviour yet.
- **WP-2: Backend params** (B-1, B-2, B-4..B-7, B-11). Split per module and landed before the module package that needs them.
  - *Exit:* one api spec per param; contracts rebuilt.
- **WP-3: Attendance.** T-1..T-15 with PR-T1..PR-T3.
- **WP-4: Roster.** R-1..R-11 with PR-R1..PR-R3.
- **WP-5: Employees.** E-1..E-10 with PR-E1..PR-E3. E-9 waits on Dep-1.
- **WP-6: Payroll.** P-1..P-13 with PR-P1..PR-P5. P-10's month waits on CH-1.
- **WP-7: Admin.** A-1..A-20 with PR-A1..PR-A3.
- **WP-8: Portals, notifications, reports, Home.** RP-4 with PR-X1. RP-1..3 wait on Dep-3.
- **WP-9: Billing.** B-1..B-7, **after Dep-2** (p7-w3 merge), written against the merged pages.
- **WP-10: Journeys, walk and docs.** The cross-module journeys (§11.4), then the ops guide and end-user training updates.

Parallel lanes follow the project's worktree and lane-DB recipes.

**Separate from the packages above:**
- **HP-1** is a high-priority authorization fix with its own branch, review and specs.
- **CH-1** is a proposed behaviour change with its own branch, review, DECISIONS entry and specs.
- Neither is part of any Work Context package, and neither waits for one. Only P-10's month integration waits for CH-1.

**Completion.** The feature is complete when all of the following hold:

1. Every registry entry is `integrated`, or `none`/`excluded` with a reason.
2. Every **F\*** has its backend item landed.
3. Every dependency-blocked screen (§6.9) is connected **and** passes its screen and context specs.
4. All journeys pass in the walk.

If a dependency is still open, the feature is reported as **not complete**, with that list.

---

## 10. Backend changes for this feature

All of these are **additive** params on strict schemas: contract + service predicate + api spec + contracts `dist` rebuild. None needs a migration, except the optional B-10.

| # | Endpoint(s) | Change | Unblocks |
|---|---|---|---|
| B-1 | `GET /persons` | `client`, `department` (EXISTS over live contracts, reusing `search.ts:41-72`), `period` (contracts overlapping the month). `/identity/merge-candidates`: `person` | E-1, E-5, picker narrowing |
| B-2 | `GET /persons/:id/contracts` | `period` = contracts overlapping the month | Panel placement preview; contract preselect |
| B-4 | Rostering | `/assignments` + `client`, `site`. `/transition-days` + `client`, `site`, `person`. `/patterns/duplicates` + `department`. `/shift-types` + `include_global`. `/special-periods` + hierarchical `scope` + month overlap | R-1, R-3, R-5, R-8, R-11 |
| B-5 | `GET /review-queue` | `person` | T-7 |
| B-6 | Payroll | `/payroll/periods` + `client`, `department`. `/payroll/runs` + `site`, `department`. `/ss-assessments` + `person`, `department`, `client`. `/advances` + `period`, `site`, `department`. `/leave-requests` + `site`, `department`. `/payments` + `person`. `/internal-transfers` + `department` ("either side") | P-1, P-3, P-5, P-6, P-8, P-10, P-13 |
| B-7 | Billing | `/billing/lines` + `client`, `site`. `/credit-notes` + `client`, `period`. `/profitability` `scope_kind=client` | B-1, B-4, B-6 |
| B-10 | *(optional, later)* | `user_preference` + `GET/PUT /me/preferences` (`@SelfService`) for cross-device sync | Not planned now (D-1) |
| B-11 | `/users` | `scope_kind` + `scope_ref` | A-13 |

- **Every new param keeps the endpoint's existing scope semantics.** A value outside the caller's scope yields an empty list or 404, never data.
- **No endpoint is added or widened to expose catalogues a session cannot read** (§3.1).
- B-3, B-8 and B-9 of revision 1 are retired. B-3 needed no change. B-8 is now HP-1 (§8.1) and B-9 is now CH-1 (§8.2).

---

## 11. Verification

### 11.1 Registry completeness (app unit)

- Every `SCREENS` id has a spec, and every `excluded` has a `why`. Every `blocked-by-dependency` names its dependency.
- At completion, nothing is `pending`, and nothing is `blocked-by-dependency` unless the report lists it.
- **Adapter key-set tests.** Each F/S dimension sends exactly the keys its hook declares.

### 11.2 Resolver and availability (pure, table-driven)

- **Field states.** Each field is tested across these inputs combined:
  - URL: value, `all`, or absent;
  - global value: unset, valid, invalid, unauthorized or incompatible;
  - the page-level switches: paused and `ctx=off`;
  - whether the screen supports the dimension.
- **Availability comes from permissions, never role names.**
  - Sessions with every combination of `org.client.read`, `org.site.read`, `org.department.read`, `identity.person.read` and `portals.*` get exactly the dimensions of §3.1.
  - A session lacking `org.client.read` never triggers a `/clients` request.
- **Month.**
  - `current` rolls over at the Asia/Amman month boundary (fake clock).
  - The derived day, week, year and range values are correct.
  - An exact period match preselects; a missing one leaves the target empty.
  - A cycle is never selected.
- **Hierarchy.**
  - Choosing a department implies its site and client.
  - An explicit page site with an inherited department from another site comes out *incompatible*, and the global context is unchanged.
- **Fallbacks** never reach the URL.

### 11.3 Screen specs (per module package)

- **Inheritance and overrides.**
  - An inherited value sends the right params, and an explicit value overrides it.
  - «الكل» removes the restriction. Clearing a chip does not re-restrict. «العودة إلى سياق العمل» restores inheritance.
- **Blocked fields.** A blocked field fires no data request and offers «اختيار / عرض الكل».
- **Displayed controls match the data.** The chips and pickers show exactly the values the data request used.
- **Empty states.** The empty state lists the active restrictions and offers only removal actions.
- **Scope changes.** A `scopeKey` change resets every page namespace and clears selections, and no previous-scope rows are shown.
- **Write safety.**
  - A write target is empty unless explicitly chosen or an exact match applies.
  - `ScopeConfirm` names the inherited parts.
  - A dialog's snapshot survives a context change.
  - The dirty guard blocks applying a new context.
- **Existing deep links** land as explicit selections and survive back/forward. This covers every link in §2.6, T-7's included.
- **History (D-5):**
  - A filter change or a page turn does not grow `window.history.length`. The URL is replaced.
  - A navigation does push an entry.
- **Views (D-7):** T-14 never changes level because of the context. On each level, only that level's dimension reaches the request, and the other one is listed as «غير مطبَّق في هذا العرض».
- **A-18 invite (D-9):** the client field starts empty with any context set. Submitting without a client is refused client-side.
- **Accessibility (D-10):** the context button exposes `aria-expanded` and a full `aria-label`, the panel traps and returns focus, and `Esc` closes it. Check with an axe run on the shell.

### 11.4 Cross-module journeys (browser walk, playwright-core per the existing walk mechanics)

1. **Supervisor day.**
   - Set site + department + current month, then T-1 → T-2 (derived day; the sign-off confirmation names the scope) → T-7 → T-13 → R-7.
   - Change two or three filters on T-13, then press Back once. It returns to the previous screen (T-7), not to an earlier filter state (D-5). Forward returns to T-13 with its last selections.
   - Reload on each screen keeps its local selections.
   - Opening a screen from the sidebar starts fresh.
   - On T-2 with the current month in context, the day is today. Switch the context to another month: the day becomes the 1st. Open T-2 from a link carrying `date=`: that date is kept (D-6).
2. **Follow one employee.**
   - Set the employee + a fixed month, then E-2 (no `?person`) → T-4 → P-4 → P-7 → R-5 → T-6.
   - Opening E-2 from E-1 for another person: the URL wins. Back to E-1 restores its filters.
3. **Local override versus global.**
   - On T-13, pick another site. The context department shows as incompatible and is not applied.
   - «العودة إلى سياق العمل» restores it. The global context never changes.
4. **Explicit all versus return.**
   - On T-7, «عرض الكل» shows all sites.
   - Clearing the chip does not re-restrict. «العودة إلى سياق العمل» does.
5. **Payroll safety.**
   - With a context department + month, P-2 preselects only the exact cell and the confirmation names it.
   - A department-month with no row leaves the target empty. P-11 behaves the same way.
   - P-10 shows the W-6 callout and does not inherit the month (until CH-1). After CH-1, the confirmation shows the pre-generation summary.
6. **Existing deep links.**
   - R-2 → R-3 `?site&period&cycle`, T-5 ↔ E-4 badge focus, P-1 → T-7 `?kind`, and N-1 → E-7 `?draft` all land correctly with any context set.
   - Back returns to the source screen with its selections intact.
7. **Tabs and accounts.**
   - Two tabs with two sites never affect each other. A new tab starts from the last applied context.
   - After logout, the tab context is cleared. The same user logging in again gets their preference back, revalidated. A different user never sees it.
   - After a scope is revoked, the next restore shows «لم يعد متاحاً», with no silent fallback and no request for that field.
8. **Permission-shaped availability.**
   - A session without `org.client.read` has no client level and sends no `/clients` request.
   - An external session sees department + month only. A self-service session sees the month-only control on S-1 (D-8).
   - On tablets, T-10 keeps its device site, and T-11 never changes it.
9. **Offline.** T-10 with the network off reads the context department and validates it against the cached slice.

### 11.5 API specs

- One spec per B-item: the new param filters correctly, values outside scope keep the existing semantics, and the strict schemas still reject unknown keys.
- HP-1 and CH-1 each have their own regression coverage (§8.1, §8.2), reviewed separately from the feature.

---

## 12. Assumptions and decisions

### Assumptions

- **A-1.** One legal entity in practice. Keys still carry `legalEntityId`.
- **A-2.** Department → site moves are rare. The tree is revalidated on each `/auth/me` refresh.
- **A-3.** «الشهر الحالي» is the Asia/Amman business month.
- **A-4.** Audited reads caused by context-driven E-2 opens are acceptable.
- **A-5.** Billing integration targets the p7-w3 pages as merged.

### Decisions

| # | Decision | Status | Resolution / preferred default |
|---|---|---|---|
| D-1 | Where the context is stored | **Settled** | Per-tab contexts, initialised from the current user's last saved context in that browser. No cross-device sync for now (B-10 not planned) |
| D-2 | Logout behaviour | **Settled** | Clear the tab's active context; keep that user's saved preference; revalidate saved selections against current permissions and entities on restore |
| D-3 | Client (and other) dimension availability | **Settled** | Follows permissions, capabilities and authorized scope (§3.1). No role-name rules; no access broadened to make a filter available |
| D-4 | Lifetime of page overrides | **Settled** | Per visit (URL). The sidebar opens a screen fresh and inheriting. Back/forward restores the previous visit's local selections |
| D-5 | Browser history | **Settled** | Filter changes (and paging, FB-2) **replace** the current visit's URL. Only real navigation pushes an entry. Back returns to the previous navigation entry and never undoes individual filters. Each visit's local selections survive reload and back/forward (§3.4) |
| D-6 | Default day on day screens (T-2, T-6, T-9, C-1) | **Settled** | Today for the current month, the first day for other months. **Fallback only:** an explicitly selected or deep-linked date is never overridden (§3.7) |
| D-7 | View selection (T-14 and every screen with views, levels or tabs) | **Settled** | Keep the current view and apply only the filters relevant to it. Never switch views automatically (§3.6) |
| D-8 | Employee self-service | **Settled** | The month-only context control is included (§4.4) |
| D-9 | External invitations (A-18) | **Settled** | The invitation form requires an explicit client selection. The client is never inherited from the context or defaulted to the first client (W-7) |
| D-10 | Keyboard shortcut | **Settled (deferred)** | No shortcut for now. A clear, accessible button instead (§4.1) |
| D-11 | Disconnected screens (E-9, B-1..B-7, RP-1..3) | **Settled** | In scope, in the matrix and registry with target specs, `blocked-by-dependency`. Integrated only when connected and tested. This feature does not rebuild them |
| D-12 | Payment-file scope (CH-1) | **Settled** | The selected month by default, plus an explicit «كل الأشهر» option within authorized scope. An instruction's month is its settlement's `period_ref`. There is a pre-generation summary (scope, count, totals, excluded held), and generation enforces the same scope through `preview_hash`. It is a proposed change to intended behaviour, reviewed on its own (§8.2) |

- **Settled by the owner in revision 2:** share links are not a requirement. There is no snapshot or share action (§3.4).
- **No decisions remain open.** Settled decisions do **not** authorise implementation. That includes WP-1…WP-10, HP-1 and CH-1: each needs a separate, explicit instruction from the owner.

---

## 13. Evidence index

- **Registry and shell:** `app/src/nav/screens.ts`, `app/src/App.tsx`, `app/src/shell/*`, `app/src/ui/Page.tsx`, `app/test/render.test.tsx:29-35`.
- **State plumbing:** `app/src/api/query-plumbing.ts`, `app/src/lib/remembered-choice.ts`, `app/src/lib/business-date.ts`, `app/src/pages/attendance/site-department-scope.ts`.
- **Auth and scope:** `app/src/api/auth.ts`, `api/src/kernel/iam/index.ts:129-162`, `api/src/platform/http/validation.pipe.ts`, `api/src/platform/http/permission.guard.ts`, `api/test/authz/matrix.ts`.
- **Data model:** `api/db/migrations/0101_org.sql`, `0103_identity.sql`, `0200_rostering.sql`, `0311_*.sql`, `0501_pay_cycle.sql`, `0502_accounting_period.sql`.
- **HP-1:** `api/src/surfaces/portals/{client-portal.service.ts,portal-scope.ts}`, `api/test/gates/p6/portal-scope-predicate.spec.ts`, PD-459, PD-473.
- **CH-1:** `api/src/money/disbursement/{file.service.ts,suspense.service.ts,instruction.service.ts,settlement.service.ts}`, `api/db/migrations/0510_settlement_and_payment.sql`, `packages/contracts/src/payroll/payments.ts:23-97`, `api/test/gates/p5/payment-file-recall.spec.ts`, `api/test/invariants/inv-13.spec.ts`.
- **Per-screen citations:** the "Code" columns of §6.
