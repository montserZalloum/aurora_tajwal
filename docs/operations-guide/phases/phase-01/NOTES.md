# Phase 1 — Research notes

Internal notes for whoever maintains the guide: evidence, confidence, and defects noticed. Not for trainees. Discovery reports (four Sonnet readers, verified by the orchestrator) are summarised here; the raw reports lived in the session scratchpad and are not in the repo.

## Method

1. Four parallel readers: R1 orientation/IAM, R2 clients/contracts/packages/price lists, R3 sites/departments/titles/lookups/holidays/site profiles, R4 end-to-end lifecycle.
2. Every claim in the lessons was either (a) quoted from a page component / contract schema / service file with a line pointer in the reader's report, or (b) spot-checked by the orchestrator against the source before being written. Spot-checks performed: attendance/period status enums, close segregation rule, `no_chain` skip, A-1 empty-chain «إنشاء عقد» gating and first-contract form, first-contract defaults and validation messages, future-versus-started lock behavior, «إصدار جديد للعقد» wording, absence of site/work-package/price-list create hooks in any screen, A-2 close dialog labels, A-6 six tabs, A-11 disabled apply, A-5 rate dialog location, A-4 clone confirm label, A-8 labels, A-13 invite/grant/deactivate labels, absence of invitation-token display and accept page, `scope_ref` being an id.
3. No browser walk was performed this session (screenshots deferred). All labels are from source, which is what renders.

## Confidence per lesson

| Lesson | Confirmed | Inferred / caveats |
|---|---|---|
| 01 | Roles list, lifecycle stages, built/not-built boundary (`docs/phases/README.md`, `STATUS.md`) | The "six rules" are a synthesis of repeated code comments (INV-10, §5.8 reason rule, half-open ranges, scope fail-closed, INV-5 money) |
| 02 | Login labels/messages, lockout 5/15 (env-configurable), 12 h session, home page content, sidebar/top bar/status bar content, locked-screen text, live bell in status bar | Ctrl+K wiring not verified; offline-cache behaviour described from `AuthBoundary.tsx` only |
| 03 | A-13 tabs, table, dialogs, labels, reason rule, self-lock; role permissions from `matrix.ts`; A-18 lifecycle from page + `external.service.ts` + gate walks | The invitation delivery gap (Q-05); which role "the Admin" is (Q-10) |
| 04 | A-1 labels, statuses, empty-chain «إنشاء عقد» gate, first-contract dialogue and defaults, validation/server-refusal messages, future-versus-started lock semantics, successor wording and half-open range, overlap constraint, expiry cascade (`A01Clients.tsx`, `a01.spec.tsx`, `commercial-contract.service.ts`; E-3 has no commercial-contract successor label) | Q-01 is no longer unverified: A-1 creates the first contract after the server answers with an empty chain, and the lesson now teaches the on-screen path. No browser walk has been performed; production deployment differences remain unverified. |
| 05 | All A-2 labels, department dating, close semantics, reopen-as-new-row, exclusion constraint (gate spec); site creation dialog labels/validation/permission from `matrix.ts:851-856` and the authoritative spec for «موقع جديد» (2026-09-20) | Site editing (remainder of Q-02); `profile_id` semantics on create (Q-13) (Q-14 closed 2026-09-20: one business timezone, Asia/Amman — all sites are in Jordan) |
| 06 | All A-5 labels, successor-rate semantics, default-rate-not-in-money-path (gate spec) | — |
| 07 | All A-6 labels, six domains, archive semantics, SWIFT regex | Seeded allowance kinds all `allowance` (Q-12) |
| 08 | A-3 columns/status cycle/full-body PUT; A-4 statuses, preview→confirm, clone, active-list refusal, archive-not-delete, exact-decimal compare (gate specs) | Package/price-list creation and activation (Q-03, Q-04); contract-liveness check (Q-11) |
| 09 | A-8 labels, block creation, recognition matrix, treatment labels, DD-8 default, archive revert scope | Exact behaviour of archiving a holiday over approved/paid days is summarised from `holiday.service.ts` comments (PD-86), not traced end-to-end |
| 10 | Composed from the above | The "morning checks" table is a recommendation, not a documented procedure |

## Defects / inconsistencies noticed (NOT fixed — investigation only)

1. A-2: site creation is now on screen («موقع جديد», 2026-09-20); site *editing* still has no UI (`PUT /sites/{id}` server-only), and the `العميل` column and site stat still render the raw client id.
2. A-3: no create UI; only status cycling. Consumption always 0 by design until billing.
3. A-4: no create-empty-list or activate action in the UI; `PUT /price-lists/:id` (header/status) has no hook.
4. A-13/A-18: invitation token never displayed; no e-mail transport; no accept-invitation page in the app.
5. No password reset / forced change anywhere.
6. A-13 scope reference placeholder «CEM» suggests a code; schema requires an id.
7. Top-bar bell badge hardcoded "7"; top-bar "connected" indicator static; top-bar menus not permission-filtered (sidebar is); two help-menu items have no target.
8. Home page tiles and status-bar "demo data" disclaimer are prototype leftovers.
9. Seed: U-152 titled "internal auditor" but granted super_admin; U-160 titled "data-entry clerk" but granted site_manager.
10. Seed: `Client.priceList` / `invoiceTemplate` in seed-data are never written to `commercial_contract`; `invoice_template_id` is NULL for every seeded contract. Six of seven seeded price lists are active with zero rows (documented as deliberate).
11. Seed: all ten allowance/deduction kinds stored as `allowance`.
12. A-6 sidebar summary text still lists departments and reason codes.
13. A-11: «استنساخ» calls a non-existent route; «تطبيق على موقع» disabled with a stale "requires site table — phase 1" hint.
14. A-1 holiday-recognition card is a stub while A-8 implements the feature.
15. Two similarly named permissions gate adjacent reads (`iam.user_account.read` vs `iam.users.read`) — naming drift, not user-visible.

## Seeded example data used for realism

Clients CL-01…CL-07 with one contract each; sites CEM, JPMC, GLD, GAS, TAD, AMCO, ATR, SHD; Cementra's dated departments (CEM-SHRD closed 2026-06-30, CEM-WASH closed 2026-04-30); job titles JT-01…JT-15 (+JT-TRN, JT-SCF); lookups as listed in Lesson 7; 2026 holidays as listed in Lesson 9; Cementra's priced list PL-CL-01. The fictional running example (CL-08 Al-Nour, NUR site, JT-16, U-181 Sara, Khalid) was chosen to avoid colliding with any seeded code.
