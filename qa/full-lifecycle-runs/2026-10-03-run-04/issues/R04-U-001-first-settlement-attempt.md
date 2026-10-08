# R04-U-001 — first P-12 settlement attempt

- Class: uncertain
- Scenario verdict: recovered; final settlement PASS
- Product defect: not established.

The first P-12 action at journey-log.md row 149 returned API_NON_2XX, but its response body was not persisted. The required settlement workflow at that point was incomplete: P-11 close approval and reopen for settlement had not yet been completed. After the close/reopen sequence, P-12 settled all four employees (journey-log.md rows 155-157, data/p12-settlement-cohort.json, sql/r04-p12-settlement-readback.txt).

Because the initial response is missing, the exact refusal and root cause cannot be asserted. The same business action completed later; no clean product defect repro is available.
