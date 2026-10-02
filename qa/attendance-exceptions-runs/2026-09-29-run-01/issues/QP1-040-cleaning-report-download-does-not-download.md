# QP1-040 — T-5 cleaning report download produces no file

- Status: OPEN
- Severity: P2
- Stage: QB08; build `e4e84ab0`; isolated DB `tajwal_qa_att_r01`
- Role: U-140 `project_manager`; route `/attendance/import`, batch 1 for the pseudonymised July BioTime cohort.
- Expected: the visible «تنزيل تقرير التنظيف» control yields a downloadable cleaning report for the completed batch. The batch has 250 parsed punch rows, 222 kept and 100 pairs, so the report is populated.
- Observed: the button is visible and clickable, but no browser download event occurs within three seconds and no file is saved. The same outcome occurred in QB02 and a clean QB08 reproduction. The inline report remains visible.
- Reproduction: open T-5, select the completed `QP1-batch-1-july.xlsx` batch, open its cleaning report, click «تنزيل تقرير التنظيف», and watch for a browser download. No hidden API call is used.
- Impact: the operator cannot retain the cleaning audit artifact offered by the UI. Import and inline cleaning totals remain available, so later attendance cases can continue.
- Evidence: `data/QB08-cleaning-download-repro.json`, `screenshots/qb08-cleaning-download-repro-after.png`, sanitized `traces/qb08-cleaning-download-repro.zip`, and the earlier `data/QB02-QB04-t5-import-progress.json`.
- Diagnosis after mismatch: the current button handler shows a toast but does not start a file response or browser download. This is diagnosis only; expected behaviour comes from the labelled UI action and T-5 cleaning-report requirement.

## QB61 harness/product check

The shared T-5 action was extended to observe the browser download event for 12 seconds, all network responses during the click, `URL.createObjectURL`, programmatic anchor clicks and console errors. The control was visible. The result was **no download, no response, no blob URL, no anchor click and no console error**. This rules out the original three-second harness timeout and a file-saving path error; the offered UI action never initiates a download. The earlier visible toast did not recur in this inspection, so the diagnosis above is narrowed to an inert download action. Verdict remains **FAIL / product / P2**. Evidence: `data/QB61-cleaning-download-diagnostic.json`, `traces/qb61-cleaning-download-product-harness.zip`.

## Resolution — QP-1 fix programme, 30 Sep 2026

**FIXED — verified through the UI.** Fix `29a0e797` (burn-down BD-B11, landed after the QP-1 build): the button handler only showed a toast; it now builds the Arabic CSV (BOM) from the polled server cleaning report and saves it (`saveFile`). Spec: `app/test/pages/t05.spec.tsx`. Retest RT-040 on `702aea5b` (U-140, `t5.downloadCleaningReport`): a real 1,072-byte CSV; 250 parsed / 222 kept / 100 pairs match screen and SQL. Evidence `fix-retest/RESULT.md`.
