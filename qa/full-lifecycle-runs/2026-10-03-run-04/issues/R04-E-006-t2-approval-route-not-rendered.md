# R04-E-006 — T-2 does not render a valid approval route

- Class: **environment/setup** — stale `app/dist` was served after the main merge.
- Severity at initial stop: **P1 / high**; current product status: **resolved by rebuilding the QA app**.
- Role: U-112/site supervisor on the QA Phosphate R04 July 1 daily sheet.
- Expected: T-2 loads the available approval route from the daily-sheet approval response, presents the destination picker, and permits `signAndSend`.
- Actual: the UI shows `تعذّر تحميل مسار الاعتماد` / `تعذّر الاتصال بالخادم`; the approval strip has an empty path and the shared action cannot find an enabled route control. The captured approval GET returned HTTP 200 and its body passed the built `dailySheetApprovalResponseSchema`; the browser diagnostic recorded no failed requests or browser errors. No approval POST was submitted.

## Reproduction

On the merged `abc1962c` build in the guarded `tajwal_qa_e2e_r04e` environment, open T-2 as U-112 for 2026-07-01, QA Phosphate R04 Site / QA Phosphate R04 Operations. The rendered sheet contains the four cohort employees and the QA-E02 device segment. The route warning is visible. Repeated `t2.signAndSend` attempts fail before a POST, first with `SELECTOR_NOT_FOUND` and then timeout; reopening the screen reproduces the same callout. The required API response remains valid in the diagnostic capture.

## Evidence

- T-2 UI and route diagnostic: `data/r04e-t2-approval-diagnostic.json`; `screenshots/r04e-t2-approval-diagnostic.png`.
- Approval response schema probe: `data/r04e-t2-approval-schema-probe.json` (five captured responses, all schema-valid; the target sheet is unsigned with one worker and 45,900 payable seconds).
- Shared action attempts and unchanged unsigned read-back: `journey-log.md` Delta 6 T-2 rows; `screenshots/r04e-t2-approval-readback.png`.
- Guarded UI/API health evidence and T-2 action traces are retained with the R04E environment artifacts.

The failure is in rendering/using an available approval response in the business UI; it is not classified as an action-selector defect. The independent A-17 picker failure is R04-E-007.

## Delta 7 ruling and resolution — environment/setup

The stale route failure was not a product defect. The QA app on port 4573 served `wt-r04/app/dist` built on 4 Oct at 21:03, before merge `d9217596`. WS-G migration 1157 removed `times_unknown`, `manual_in_at`, and `manual_out_at` from the strict `dailySheetWorkerApprovalRowSchema`; the stale UI bundle still required those fields. Consequently `dailySheetApprovalResponseSchema.parse` failed client-side and displayed the generic amber fallback with no `messageAr`, although the fresh server response was valid. The issue is reclassified as **environment/setup**; keep the initial stale-bundle reproduction above as history.

After `pnpm -C app build` and restarting the guarded r04e stack, T-2 rendered its route and U-112 sent all 29 July sheets; U-140 completed T-16 for all 29, and U-171 completed C-1 for all 29. July 4 also completed through T-2 → T-16 → C-1. Creating the A-17 authorization later changed QA-E03's July 25 classification and intentionally reopened that day's approval cycle; U-112 re-sent it, then U-140 and U-171 completed it. The T-2 UI helper timed out waiting for the sign response despite the write committing; the workflow readback showed the U-140 project-manager station, after which the remaining chain completed. That helper timeout is a harness recovery, not this issue.

Evidence: `data/r04e-t2-approval-diagnostic.json`; `screenshots/r04e-t2-approval-readback.png`; `data/r04e-t2-month-approval-routing.json`; `data/r04e-t16-july-approval-routing.json`; `data/r04e-c1-july-client-approval-routing.json`; `data/r04e-jul04-approval-chain.json`; `data/r04e-jul25-post-a17-approval-chain.json`; `screenshots/R04E-C1-jul25-recompleted-after-a17.png`. Standing rebuild step is recorded in `scope-and-environment.md`.
