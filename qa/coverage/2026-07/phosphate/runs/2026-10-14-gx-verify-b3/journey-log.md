# GX-QB3 journey log — one row per business case

| Case | Actor | Expected | Actual | Verdict | Class | Evidence |
|---|---|---|---|---|---|---|
| 1. F01 current/carry | QA payroll + distinct QA HR | Canonical slip, pending zero effect, approval/carry exactly once, freeze/settlement same source | #6 form/read agree; −1.23 once; #7 carry; zero P-3 delta; #7 frozen/assembled | PASS | — | data/money-fixes.json; data/money-close.json |
| 2. F02 row amounts | QA payroll | 33 numeric fields, matching rows and full-filter footer totals | 33/33 UI/API/SQL fields and all footer totals agree; 11 P-4 nets agree | PASS | — | data/money-fixes.json; data/p4-all-net-validation.json |
| 3. Money lifecycle | QA payroll + distinct QA HR | Frozen slips, positive settlements/instructions, cash file, two-actor close/refusals | 11 assembly / 9 settlement; 6893.03 file; closed snapshot #7; PeriodClosed refusals | PASS | — | data/money-close.json |
| 4. Authorized reopen/reclose | U-140 PM + QA payroll/HR | Reasoned reopen, audit, correction, re-close if allowed and refusals | Seed setup corrected via standard p5 loader; reopened; correction #8; reclosed; final refusals | PASS | — | data/reopen-environment-setup.json; data/money-reopen.json; data/money-final.json |
| 2026-10-14T00:06:14+03:00 – 2026-10-14T00:06:17+03:00 | QA-GX-QB1-PAYROLL | P-11 | readReadiness | readReadiness completed on P-11 | Action completed. | before: not captured<br>after: screenshots/b3-safe-final-closed-period.png<br>trace: not captured | PASS |
| 2026-10-14T00:06:17+03:00 – 2026-10-14T00:06:18+03:00 | QA-GX-QB1-PAYROLL | P-10 | readInstructions | readInstructions completed on P-10 | Action completed. | before: not captured<br>after: screenshots/b3-safe-two-version-instructions.png<br>trace: not captured | PASS |
| 2026-10-14T00:09:34+03:00 – 2026-10-14T00:09:36+03:00 | QA-GX-QB1-PAYROLL | P-11 | readReadiness | readReadiness completed on P-11 | Action completed. | before: not captured<br>after: screenshots/b3-safe-final-closed-period.png<br>trace: not captured | PASS |
