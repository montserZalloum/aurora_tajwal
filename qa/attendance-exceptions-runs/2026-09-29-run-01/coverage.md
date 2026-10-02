# Coverage delta — QP-1 Run 01 vs `qa/screen-coverage-after-run-02.md`

Levels as in the reconciliation (FULLY = primary workflow driven through the UI, result read back, DB/downstream check). Only rows that changed or got stronger are listed. Evidence roots: `RUN` = this folder; `P1` = `part1-amend-retest/`; `RP` = `part1-replay/`.

## Screens

| Screen | After Run 02 | After QP-1 | What made it stronger | Evidence |
|---|---|---|---|---|
| E-3 Contracts | FULLY (fix unverified) | **FULLY — #020/#021 fix verified through the UI**, twice | Mid-month amend (B2), pre-fix amend re-priced (A2), straddling allowance split (C7), month-start move (C4), in-month allowance change (C1); independent replay | `P1/RESULT.md`, `RP/RESULT.md` |
| T-5 Import console | FULLY | FULLY (+ second batch, cleaning report read; download **FAIL** QP1-040) | Real BioTime July batch + derived June batch; duplicate refusal | `coverage-inputs.md` T5 rows |
| E-4 Badge mapping | FULLY | FULLY (+ **unknown badge → auto-reprocess**, F-29) | E05's 47 punches reprocessed | `QP1-C-UNKNOWN-BADGE` |
| T-6 Punch inspector | PARTIALLY | PARTIALLY (punch read for person-day; repair **not exercised**, QP1-092) | Real candidates searched; UI limitation found | `data/QB54-T6-search-conclusion.md` |
| T-7 Review queues | PARTIALLY | **FULLY** | Punch kinds: orphan (reject), multi-IN leftover and >20 h span (defer + escalate), midnight/PH decide incl. supersession, A-17 attach resolution; permission denial | `QP1-C-*`, `QP1-D-*` rows |
| T-8 Adjustments | NOT COVERED | **FULLY** (audit after reload UNVERIFIED — PD-145) | +1 h with reason + effective date, ceiling refusal, downstream OT +3,600 s | `QP1-C-T8-*`, `QP1-P2-DELTA-QP1-E01` |
| T-1 Monthly grid | FULLY | FULLY (+ guard battery: duplicate 409, pre-contract 422, no-reason 422; U-104 denial) | Real absence corrected by entry | `QP1-C-T1-*` |
| T-2 Daily sheet | PARTIALLY | PARTIALLY (+ rest-day and June holiday acceptances) | Sign-off / reject still not done | `QP1-C-REST-ACCEPT-*` |
| T-4 Employee month | FULLY | FULLY (+ June holiday buckets, per-contract split read for B2) | | `RP/RESULT.md`, June PH read |
| A-17 OT authorisations | FULLY | FULLY (+ person-day grant by U-140 authorised by U-152, attached to the T-7 item, premium JOD 64.6902 in P-4) | «إرفاق تفويض» click itself still unexercised (auto-attached) | `QP1-C-A17-OT-AUTH`, `QP1-C-T7-ATTACH-AUTH` |
| A-19 Queue SLAs | NOT COVERED | **VISITED ONLY** (settings read: `midnight_ph_choice` non-blocking; six blocking kinds) | Read used to judge close readiness | `data/QA03-a19-ui-read.json` |
| P-11 Close | FULLY | FULLY (+ readiness with exception blockers; undecided midnight item non-blocking — API read for June) | | `QP1-P11-*` |
| R-7 المطلوب | FULLY | FULLY (+ re-read after a mid-month amend: 104 + 104) | | `P1/RESULT.md` |
| P-2 / P-4 / P-12 / P-10 | FULLY | FULLY (two-slip months after amend; P-10 void of a stale file; baseline → after deltas for attendance corrections) | | `P1`, `RP`, `QP1-P2-DELTA-*` |

## Features

| Feature | After Run 02 | After QP-1 |
|---|---|---|
| F-25 E-3 amend (dated successor) | FULLY (month-start only) | **FULLY incl. mid-month + downstream pay** |
| F-29 E-4 resolve unresolved badge + auto-reprocess | NOT COVERED | **FULLY** |
| F-38 T-5 re-run / cleaning report | PARTIALLY | PARTIALLY (report read; download FAIL QP1-040) |
| F-40 re-classification | VISITED ONLY | **FULLY (automatic after each UI correction; no manual trigger needed)** |
| F-44 T-8 adjustment (reason, cap, actor) | NOT COVERED | **FULLY** |
| F-45 T-6 raw punch inspection | PARTIALLY | PARTIALLY → stronger (per person-day read incl. cleaning state) |
| F-46 T-6 manual pairing / repair | NOT COVERED | NOT COVERED (no legitimate candidate; QP1-092) |
| F-48 A-17 authorisation → OT paid | PARTIALLY | **FULLY** (P-4 premium line read) |
| F-49 T-7 defer / escalate | NOT COVERED | **FULLY** |
| F-50 T-7 midnight / PH decision | VISITED ONLY | **FULLY** (derived holiday crossings; supersession) |
| F-51 T-7 other punch-based kinds | NOT COVERED | **PARTIALLY** (orphan, unpaired/multi-IN, >20 h, unknown badge; not geo/ambiguous attribution) |
| F-95 midnight / PH split on a holiday crossing | NOT COVERED | **FULLY on DERIVED data** (real holiday punches unavailable); QP1-091 spec gap |
| F-15 queue-kind SLA / blocks_close | NOT COVERED | VISITED ONLY (read, not configured) |
| F-71 server-side refusals for the wrong role | PARTIALLY | PARTIALLY → stronger (T-1/T-6/T-7/T-8 403s for U-104) |

## Net effect on the Run 02 summary

- **T module:** 3 → 5 FULLY (T-7, T-8).
- **A-19:** NOT COVERED → VISITED.
- **Still NOT COVERED in attendance:** T-3, T-9…T-15 (T-13/T-14 not opened in this run).

## Update — QP-1 fix programme, 30 Sep 2026 (`REPORT.md` §13)

Evidence roots: `FR` = `fix-retest/` (build `702aea5b`), `FR2` = `fix-retest-2/` (`aca13d96`), `R3` = `fix-retest-2/r3/` (`409d96a0`).

| Screen / feature | After QP-1 (29 Sep) | After the fix programme | What made it stronger | Evidence |
|---|---|---|---|---|
| T-5 Import console / F-38 cleaning report | PARTIALLY (download FAIL, QP1-040) | **FULLY** | Download saves the Arabic CSV; totals match screen + SQL | `FR/RESULT.md` RT-040 |
| T-6 Punch inspector / F-46 manual pairing / repair | NOT COVERED (QP1-092) | **FULLY on DERIVED data** | Cross-date overnight repair (IN-only + OUT-only files that did not auto-pair), guard: claimed punches never offered (automatic overnight, repaired, superseded) | `FR2` B1, `R3` R3-093 |
| T-1 Monthly grid — from-to correction of an automatic pair | not exercised | **FULLY** | Overnight correction supersedes the device pair; payable, classification and P-4 follow | `R3` R3-094 |
| T-8 Adjustments — audit after reload | UNVERIFIED (PD-145) | **FULLY** | Persisted history in a fresh session | `FR` RT-T8 |
| F-95 midnight / PH split | FULLY on DERIVED data; QP1-091 gap | **FULLY on DERIVED data, incl. a PH on a roster rest day, both orientations** | PD-621 split + choice; A-8 recognition change reclassifies; no phantom PH | `FR2` A1/A2 |
| F-50 T-7 midnight / PH decision | FULLY | FULLY (+ a rest-day PH item decided) | | `FR2` A1 |
| A-8 client recognition (setClientRecognition) | read only | **mutation exercised** (un-recognise / re-recognise → reclassification) | | `FR2` A1 |
| P-4 allowance-line trace | FAIL (QP1-001) | **PASS** | `allowance_share` traces on a fresh run | `FR` RT-001 |
| P-10 hold on a zero instruction | 500 (QP1-090) | **PASS** (409 refusal, no suspense row) | | `FR` RT-090 |

Net: **T module 5 → 6 FULLY** (T-6); F-38 and F-46 move to FULLY. Still NOT COVERED in attendance: T-3, T-9…T-15. Real (non-derived) holiday-month punches and a real broken overnight pair remain unsourced.

