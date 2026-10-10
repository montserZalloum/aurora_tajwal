# Journey log — Phosphate Run-02 code lane

| Date (Asia/Amman) | Actor | Screen | Business case | Expected | Observed | Evidence | Verdict |
|---|---|---|---|---|---|---|---|
| 2026-10-10 | U-133 | A-7 | Create leave type with an explicit 0.00% tier in one save | HTTP 201 and one zero-rate tier read back | Created and read back the type and its tier | `data/action-smoke-a7-create.json`<br>`screenshots/r02-a7-zero-tier-readback.png` | PASS |
| 2026-10-10 | U-140 | T-2 | Read E12's 2026-07-29 segment clocks and origins | Device clocks display in Asia/Amman; typed clocks remain as entered | Device 05:31–18:38; typed 19:00–20:00 | `data/b1-t2-e12-jul29.json` | PASS |
| 2026-10-10 | U-140 | T-7 | Read E20's unpaired-punch queue unfiltered and by site | Three July items appear in both lists | Both lists show 9 open items, including E20 on Jul 10, 12, and 23 | `data/b2-t7-after.json` | PASS |
| 2026-10-10 | U-104 | A-6 / P-7 / P-4 / P-2 | Add C16's July −102.0000 deduction, read it, recompute, then verify frozen refusal | P-4 shows the line and exact net delta; recompute carries the line; frozen run refuses edits | P-4 showed −102.0000 and net delta −102.0000; sequence 5 retained one line; frozen write returned 409 | `data/b5-c16-p7.json` | PASS |
