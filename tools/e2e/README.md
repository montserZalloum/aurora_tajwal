# `@tajwal/e2e`

Shared Playwright helpers for Tajwal UI QA lanes. Run stage scripts with `tsx`; the browser comes from the newest cached `chromium-*` under `~/Library/Caches/ms-playwright`, or from `TAJWAL_E2E_CHROME` when set.

## Quick start

Load the isolated QA environment first so `DATABASE_URL`, `SEED_DEFAULT_PASSWORD`, and `QA_EXPECTED_DB` refer to the intended QA stack. The Run 01 smoke command is `pnpm -C tools/e2e smoke`.

```ts
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '@tajwal/e2e'

const config = loadConfig()
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await context.newPage()
  await step(page, { name: 'Open payroll', actor: 'U-104', screen: 'P-11', action: 'Open P-11', expected: 'Screen root is visible' }, async () => {
    await loginAs(context, 'U-104', config)
    return gotoScreen(page, 'P-11', {}, { config })
  }, config)
} finally {
  await closeContext(context)
  await browser.close()
}
```

`createContext` sets locale `ar`, timezone `Asia/Amman`, tracing screenshots/snapshots, and loads an existing per-user storage state when `userId` is supplied. `step` saves before/after screenshots, a sanitized Playwright trace chunk, and one row in `<runDir>/journey-log.md`.

## Actions

Import screen actions from `@tajwal/e2e/actions`. Each action accepts an already authenticated page, business-key input, and optional `{ config, evidence, evidenceKey }`. The default evidence level is `none`; `shot` writes one after screenshot and a journey row, while `full` keeps the existing before/after screenshots and trace behavior. The [contract and catalogue](ACTIONS.md) list the available actions and roles.

```ts
import { launchBrowser, createContext, closeContext, loadConfig, loginAs } from '@tajwal/e2e'
import { p4 } from '@tajwal/e2e/actions'

const config = { ...loadConfig(), worktree: '/absolute/path/to/build-under-test' }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const slip = await p4.readPayslip(page, { person: 'employee job number', month: '2026-08' }, { config, evidence: 'shot', evidenceKey: 'p4-august-slip' })
  console.log(slip.net, slip.lines)
} finally {
  await closeContext(context)
  await browser.close()
}
```

Run scenario scripts with `pnpm -C tools/e2e exec tsx /absolute/path/to/scenario.ts`. Load the target stack's `.env` first, set `QA_EXPECTED_DB` to its isolated QA database, and set `TAJWAL_E2E_API_PORT`, `TAJWAL_E2E_APP_PORT`, and `TAJWAL_E2E_WORKTREE` to the API port, app port, and build under test. Run a module smoke with `pnpm -C tools/e2e actions:smoke -- --only p4` against the dedicated guarded QA clone.

## Test id convention

- Screen token is the ScreenDef id lower-cased with dashes removed: `P-11` → `p11`, `T-1` → `t1`, `A-8` → `a8`.
- Screen root is `screen-<token>`; controls are `<token>-<meaningful-kebab-case-element>`, such as `p11-withdraw`.
- Repeated rows use `<token>-row` plus a stable `data-row-key`; cells use `<token>-cell` plus `data-row-key` and `data-col-key`.
- Dialogs use `dialog-<name>`; scoped dialog actions use `dialog-confirm` / `dialog-cancel`; shared toast region uses `toast`.
- IDs are stable API: English, meaningful, and independent of Arabic labels or row position.

`tid`, `row`, `cell`, and `dialog` implement that convention in `ids.ts`; `app/src/testids.ts` registers the app's stable IDs. `gotoScreen` parses only the id/path data lines in `app/src/nav/screens.ts`, so it does not import React or lazy page components. It waits for `screen-<token>` first and temporarily accepts a visible `<main>` on stacks that predate those screen IDs.

## Error classification

`HarnessError` means the automation could not reliably exercise the UI: missing or ambiguous selector, timeout, navigation, setup, browser, database, or evidence failure. `ProductError` means the UI or API returned a product failure: non-2xx response, visible error callout, or unexpected toast. A `401` with a known logged-in actor triggers reauthentication and raises `HarnessError('AUTH_RECOVERED', ...)` so the lane retries that step. Keep those outcomes separate in reports; a selector failure is not a product defect.

## Database safety

Set `QA_EXPECTED_DB` or `TAJWAL_E2E_EXPECTED_DB`; it must match the configured PostgreSQL URL and the `tajwal_qa_*` pattern. The guard refuses `tajwal_dev`, mismatched PostgreSQL URLs, and mismatched `PGDATABASE`. `readonlyQuery` accepts one `SELECT` / `WITH`, wraps it in `BEGIN READ ONLY` / `ROLLBACK`, verifies `current_database()`, and saves output under `<runDir>/sql/`. `snapshotDb(name)` creates a QA database from the guarded database template only after the local API port is stopped and all template connections have closed.

## Lane brief snippet

> Use `@tajwal/e2e` for all Tajwal browser QA; do not create a lane-specific harness. Load only the intended QA stack environment and verify its ports/database before browsing. Use `loginAs`, `gotoScreen`, stable `data-testid` helpers (`tid`, `row`, `cell`, `dialog`), and wrap each meaningful action with `step`. Use `clickAndWaitForApi` for mutations and `readonlyQuery` for database checks. Classify `HarnessError` as harness/setup/selector/timeout (retry or block); classify `ProductError` as a visible app or non-2xx API failure. Never log `SEED_DEFAULT_PASSWORD`; keep auth state and run evidence in the configured run directory.

## Public API

- `loadConfig`, `assertGuardedDatabase`
- `launchBrowser`, `discoverChromium`, `createContext`, `closeContext`, `pinClock`
- `loginAs`, `authStatePath`
- `gotoScreen`, `loadScreenRoutes`, `parseScreenRoutes`
- `tid`, `row`, `cell`, `dialog`, `screenToken`
- `clickAndWaitForApi`, `expectToast`, `fillField`, `selectOption`, `visibleError`
- `step`, `ammanTimestamp`, `sanitizeTraceArchive`
- `readonlyQuery`, `snapshotDb`
- `HarnessError`, `ProductError`


## QA accounts and data scopes (G-29)

The p0 bootstrap creates the permission catalog and reference accounts; it has no
client/site/department estate to scope those accounts to. It is not a coverage setup.
Do **not** reseed `tajwal_fresh` (the owner's p0-only database), or run the full
business seed against a coverage cohort. Leave existing `U-*` and real users alone.

After creating the run's client, site and department with the business actions,
write `qa-org.json` in the run folder using the **persisted IDs** (no name matching):

```json
{
  "legalEntityId": "<entity ID>",
  "clientId": "<client ID>",
  "siteId": "<site ID>",
  "departmentId": "<department ID>",
  "prefix": "QA-RUN01"
}
```

`compositePersonas` is optional. `hr_site_supervisor` adds a synthetic
`<prefix>-HR-SUPERVISOR` account whose role union is exactly `hr` plus
`site_supervisor`, with the selected department scope by default. Use it only
for a case that needs one person to manage T-2 attendance and follow the T-16
device-evidence link into T-6. It does not grant A-13 role administration.
`compositeEntityScope: true` is a separate, explicit opt-in that adds the
selected legal-entity scope alongside the department scope. That data scope is
not read-only: any authorization path that accepts entity scope can use it,
including generic approval station checks when the role also matches. It can
therefore make same-entity, other-department operations eligible; verify the
specific operation's boundary instead of describing this account as
department-only. Person reads also apply any contract-level department grant,
so this composite remains department-filtered on E-2 while entity-only HR can
read same-entity people. This opt-in is required when a workflow needs the
existing entity-scoped grid and generic approval behavior together with
supervisor permissions.
The four standard personas keep their existing roles and scopes. Omitting the
option on a later run deactivates only this seeder-owned composite account and
withdraws its grants; it does not delete the account or audit history.
The opt-in `department_head` account remains scoped only to the selected
department and never receives this entity-scope option. The manifest rejects
`compositeEntityScope: true` unless `compositePersonas` includes
`hr_site_supervisor`. For example, add
`"compositePersonas": ["hr_site_supervisor"], "compositeEntityScope": true`
only when the entity-plus-department scope is needed and its broader effects are
part of the intended QA case.

With the isolated stack's `DATABASE_URL`, `QA_EXPECTED_DB=tajwal_qa_<run>` and
`QA_SEED_PASSWORD` exported, run from the worktree root:

```sh
pnpm -C api db:seed:qa /absolute/path/to/run/qa-org.json
```

This QA layer never invokes `seedThrough`/`seedAll` or creates business fixtures. It
ensures the product's reason catalogs through their existing idempotent loaders:
`seedReasonCodes` (base seed data), `loadPhase1ReasonCodes`,
`loadPayrollReasonCodes`, `loadWorkflowReasonCodes`, `loadCloseReasonCodes`, and
`loadMigrationReasonCodes`. These loaders cover the base, identity-merge, payroll,
workflow, close, and reserved migration reason vocabularies. It validates the
organization hierarchy and connected database before writing, and refuses non-QA
databases and collisions with accounts it did not create. A rerun withdraws old
grants on these synthetic accounts and applies exactly the declared scope; IDs stay
stable and unrelated users, roles, role permissions, and business data are untouched.
The password stays in the environment. Use another `QA-<key>` prefix for a second
independently scoped cohort.

| Login suffix | Role from the existing permission matrix | Data scope |
| --- | --- | --- |
| `-HR` | `hr` | Selected legal entity (central HR; T-2 and E-2) |
| `-PAYROLL` | `payroll_accountant` | Selected legal entity; P-2 run reads are entity-wide |
| `-SUPERVISOR` | `site_supervisor` | Legal entity + selected department (writes and E-2) |
| `-CLIENT` | `external_client_rep` | Selected client only, with an external verification link |
| `-HR-SUPERVISOR` (opt-in) | `hr` + `site_supervisor` | Selected department by default; selected entity + department with `compositeEntityScope: true` |

For example, prefix `QA-RUN01` creates `QA-RUN01-HR`, `QA-RUN01-PAYROLL`,
`QA-RUN01-SUPERVISOR` and `QA-RUN01-CLIENT`. These logins replace hand-granting
scopes in A-13 for routine coverage setup. HR and payroll's outside-scope witnesses must
be a **different legal entity**. Current P-2 authorization scopes runs at
that level, and T-2 permits entity-wide reads for an entity grant; do not claim a site restriction that the API does not implement.
The supervisor’s attendance writes and E-2 visibility are department-scoped;
current T-2/T-6 reads use the entity grant. The seed preserves that existing
authorization behavior. HR's normal role can read attendance and employee data but cannot capture T-2
attendance or repair device evidence; use the supervisor persona for those acts.

Regression proof: `api/test/seed/qa-user-scopes.spec.ts` drives the real E-2,
P-2 and C-1 HTTP surfaces, including refused/hidden outside-scope witnesses.
