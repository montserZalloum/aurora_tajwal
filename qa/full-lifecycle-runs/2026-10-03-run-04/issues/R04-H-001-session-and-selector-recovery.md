# R04-H-001 — UI session, selector and role-attempt recoveries

- Class: harness
- Impact: recovered; the affected journeys completed on retry or through the correct owning role.
- Product defect: no.

The C-1 continuation stopped after 16 of 29 approvals with a HarnessError that the C-1 screen root was not visible; no HTTP approval rejection was recorded. The failing-turn error itself was not persisted as a standalone artifact. A fresh-session probe then showed the still-pending 17 July sheet (data/c1-jul17-screen-probe.json; journey-log.md row 144), and the same workflow resumed. The completed API record contains 29 HTTP 200 decisions and the guarded SQL read-back shows all 29 July sheets completed (data/c1-july-client-approval-routing.json, sql/r04-c1-completion-readback.txt; journey-log.md rows 143-147). This is a harness/session failure, not evidence of a product rejection.

Other recovered harness retries remain in the raw log at rows 18, 19, 46, 47, 50, 52, 58, 88, 97, 98, 100 and 119. They are labelled timeout/selector failures, and the same actions subsequently pass in the journey. Row 154 is a P-11 timeout after an approval attempt by U-140/project_manager; P-11's owner is U-133/hr, who completed the approval at rows 155 and 164. No retry is reclassified as a product bug.

The continuation also hit unsupported Node/tsx invocation forms and one incorrect preflight department filter before using the documented pnpm -C tools/e2e exec tsx invocation and the correct QA-PHX-R04-D1 scope. Those were invocation/setup mistakes; no database outside R04 was addressed.

On the R04C rerun, C-1 again stopped in the shared UI after 15 of 29 dated approvals, with 14 still pending and no HTTP approval rejection. A fresh action session completed the remaining 14. The payable-oracle preflight then surfaced one additional July 4 record whose daily sheet had not been sent; the date was absent from the hard-coded 29-day replay list. U-112 sent the open T-2 sheet, U-140 approved at T-16, and U-171 completed C-1. Read-back now shows that record's sheet completed with a fingerprint. This additional stop was harness/setup (date omitted from replay), recovered through owning roles; it is not a product approval failure. Evidence: `data/r04c-c1-july-client-approval-routing.json`, `data/r04c-jul04-approval-chain.json`, `sql/r04c-jul04-approval-investigation.json`, and the three R04C July 4 screenshots.

## Delta 5 recoveries

The r04d C-1 stop after 15/29 was the same session/root-visibility harness issue; the remaining 14 were completed in a fresh session, and the separately omitted July 4 sheet was routed through U-112 → U-140 → U-171. Evidence: `data/r04d-c1-july-client-approval-routing.json`, `data/r04d-jul04-approval-chain.json`, and the r04d C-1/JUL04 screenshots.

Two A-4 `setPriceListRates` attempts returned `SELECTOR_NOT_FOUND` while the grade/title options were still loading; the same shared action succeeded on retry and saved the all-grades cells. This was harness timing, not a product failure. The shared `selectA4Option` wait was extended from 10 to 30 seconds; tools/e2e typecheck passed and the guarded A-4 action smoke passed 1/1. Evidence: journey-log.md rows 308-312, `data/r04d-billing-config.json`, `data/action-smoke-a4-r04d.log`, and `tools/e2e/actions/a4.ts:19-35`.


## Delta 7 r04e recovery

C-1's first long U-171 browser session stopped after 15 of 29 approvals because gotoScreen timed out waiting for the main screen root; no API rejection was recorded. A fresh-session probe showed the July 17 sheet remained pending, and the remaining sheets were completed in shorter fresh action batches. Final action readback contains 29 completed July decisions (data/r04e-c1-july-client-approval-routing.json; pending-sheet probe data/r04e-c1-jul17-inspect.json). This is a harness/session recovery, not a product rejection.

After A-17 attached authorization to QA-E03 July 25, classification reopened that day's sheet. U-112's T-2 sign action helper timed out while its submission committed; the approval strip/readback showed the U-140 station, then T-16 and C-1 completed the reopened cycle. Final chain readback confirms the completed cycle and fingerprint in data/r04e-jul25-post-a17-approval-chain.json; screenshots are screenshots/R04E-T16-jul25-reapproved-after-a17.png and screenshots/R04E-C1-jul25-recompleted-after-a17.png. Class: harness response-wait timeout, recovered through owning roles.
