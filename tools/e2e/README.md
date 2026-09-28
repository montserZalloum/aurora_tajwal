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

## Test id convention

- Screen token is the ScreenDef id lower-cased with dashes removed: `P-11` → `p11`, `T-1` → `t1`, `A-8` → `a8`.
- Screen root is `screen-<token>`; controls are `<token>-<meaningful-kebab-case-element>`, such as `p11-withdraw`.
- Repeated rows use `<token>-row` plus a stable `data-row-key`; cells use `<token>-cell` plus `data-row-key` and `data-col-key`.
- Dialogs use `dialog-<name>`; scoped dialog actions use `dialog-confirm` / `dialog-cancel`; shared toast region uses `toast`.
- IDs are stable API: English, meaningful, and independent of Arabic labels or row position.

`tid`, `row`, `cell`, and `dialog` implement that convention in `ids.ts` for now. Lane E1 is adding `app/src/testids.ts` with `TESTIDS`; once it lands, switch this generator to those constants. `gotoScreen` parses only the id/path data lines in `app/src/nav/screens.ts`, so it does not import React or lazy page components. It waits for `screen-<token>` first and temporarily accepts a visible `<main>` on stacks that predate E1.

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
