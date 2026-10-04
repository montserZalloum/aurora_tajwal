# Attendance IN/OUT model — study, product decision and implementation plan

**Revision 5 — 2 Oct 2026. STUDY AND PLANNING CLOSED; PD-673 LANDED; implementation starts at WS-A.** Tree at main `cfa01019`.
- Rev 1 was the study.
- Rev 2 folded in the owner's decisions D1–D7.
- Rev 3 folds in the owner's rulings on OD-1…OD-5 and on late device evidence after roster approval (§0.1). It adds:
  - the fingerprint-exempt treatment (§12);
  - the late-evidence workflow (§15);
  - risks and rollback points (§23);
  - an independent critical review (§24).
- Rev 4 folds in the owner's rulings on OD-6 and OD-7 (§0.2) and the final review (§25), whose fixes are incorporated.
- **Rev 5 — 2 Oct 2026: WS-0 refute pass folded in; PD-673 landed in DECISIONS.md.** The adversarial refute pass narrowed R1/R2/R3/R4/R6/R7/R8/R11/R12/R13 and refuted R5/R9/R10 as drafted; §11 now carries the final text verbatim and the plan carries the resulting corrections (see the appendix). PD-673 and the §13 doc amendments landed in the same pass. **No open owner question remains.**

**Only WS-0 has landed.** PD-673 (§11) is recorded in `docs/phases/DECISIONS.md`, and the §13 doc amendments have been applied across the specs, PRD, requirements, screens, handoff design and the M4/M5 QA rules, with supersede/amend markers in every affected row. **No product code, migration, test or seed has been written** — implementation starts at WS-A (§21).

**Method.** Five read-only lanes covered producers, screens, consumers, decisions and specs, and missing IN/OUT plus roster times plus a dev/fresh DB census. The orchestrator then spot-checked the load-bearing claims (✓).

An adversarial critic checked 24 claims, all of which held. It refuted parts of the rev-1 enforcement plan; those findings are marked **[R]**. Rev 2 added a few targeted reads (marked **[r2]**): portals, T-15, the SS day count, fingerprint-exempt handling and timesheet tests.

---

## 0. Owner decisions (2 Oct 2026) — final

| # | Decision |
|---|---|
| **D1** | New attendance never relies on hours-only or `times_unknown`. An attendance-based employee's attendance is one or more complete `IN → OUT` segments per day. Paid hours are derived from the segments plus rules. No user types a total in place of clocks. |
| **D2** | The roster may suggest IN/OUT. A supervisor-accepted suggestion may create attendance, and its source must stay visibly **"roster suggestion accepted by supervisor"**, never a device punch. |
| **D3** | No typed hour totals as attendance. Legitimate hour changes (discretion, approved reduction) are **separate adjustments on top of** the attendance record. Raw punches are never deleted or turned into invented data. |
| **D4** | Fingerprint-exempt (fixed-pay) employees have **no IN/OUT requirement**. Not punching is normal and creates no missing-punch or incomplete-attendance exception. No manual IN/OUT is typed to compensate, and no `times_unknown` is created. Punches they do make are kept and shown as evidence. Their pay is not decided by punches. Leave, absence, suspension and similar are separate decisions, never inferred from missing punches. |
| **D5** | Typed zero-hour attendance is abolished as a normal state. Absent, leave, rest, exempt and other conditions are **day states**, not zero-hour attendance records. Dependencies on zero-hour records (SS and others) must be listed and separated. |
| **D6** | The future timesheet import does not accept hours-only attendance. Attendance-creating timesheets need IN/OUT. |
| **D7** | Split shifts and incomplete attendance are supported properly. A day can hold several complete segments (`08:00→12:00`, `14:00→18:00`). IN-only or OUT-only stays evidence plus an incomplete exception and is never paid until completed. Overnight shifts, 24-hour shifts (`06:00 → 06:00 next day`), completion of a missing punch, and the distinction between raw device punches and final approved segments are all supported. |

**Target model, in four layers:**
1. **Evidence:** raw punches and raw sources, never changed or invented.
2. **Approved attendance:** one or more complete segments, except for the fingerprint-exempt.
3. **Derived hours:** computed from segments plus rules.
4. **Adjustments:** separate from attendance times.

**Rev-1 owner questions closed by these decisions:**
- Q-1: no exception for new attendance; Cementra supplies IN/OUT or a device.
- Q-2: yes, with a visible source.
- Q-3a: discretion plus approved reduction as adjustments.
- Q-4: exempt is a separate model.
- Q-5: day states.
- Q-6: IN/OUT required.
- Q-7: split shifts and incompletes are supported.

Q-3b is resolved by D3 in §11 rule R8.

### 0.1 Owner rulings of 2 Oct 2026 (rev 3) — final

| # | Ruling |
|---|---|
| **OD-1 Exempt billing** | A fingerprint-exempt employee needs no attendance records to be billed. Where the commercial contract makes them billable, billing is derived from the **billing contract's own unit and terms**, never from IN/OUT or invented attendance. Any current dependency on attendance records for this is a dependency to change. |
| **OD-2 Exempt SS days** | SS days for the exempt are never counted from punches or zero-hour records. They come from the employee's and contract's **day/entitlement state**. Abolishing zero-hour attendance must not drop SS days for an active, entitled employee. |
| **OD-3 Manual IN-only** | No supervisor path creates a final, payable manual record with IN and no OUT. Real incomplete evidence (a lone device punch) stays incomplete evidence plus an exception until repaired. |
| **OD-4 Work suspension** | Out of scope. Recorded as separate later work (§23.3). |
| **OD-5 Historical hours-only months** | No conversion of historical totals into attendance and no invented IN/OUT. Legacy history that holds only totals or money goes to a migration / payroll / opening-history path, not to attendance. |
| **L-1 Late device evidence after roster approval** | A real device punch that arrives after a supervisor accepted a roster-suggested segment **does not silently replace it**. Keep both, detect the conflict, never add the hours, never change pay silently, open a clear review. The device punch is the stronger evidence, but changing approved attendance must be visible, reviewed and audited. |

---


### 0.2 Owner rulings of 2 Oct 2026 (rev 4) — final

**OD-6 — Meaning of fingerprint-exempt.** A fingerprint-exempt employee in this model is one whose pay does **not** depend on time attendance:
- pay is fixed and is never derived from IN/OUT;
- no punches are needed to earn basic pay;
- any punches are kept as evidence only;
- not punching raises no missing-punch or incomplete-attendance exception;
- no invented attendance records are created.

An employee flagged exempt whose pay is daily, hourly or otherwise attendance-based is a **data/configuration conflict, not a business case to support**. Until it is corrected, that employee is treated as **attendance-based**. Validation and a data-remediation plan must prevent the conflict in future.

**OD-7 — Billing an exempt employee priced per hour.** Salary and client billing are separate concepts. An exempt employee may have a fixed internal salary while the commercial contract prices them per hour.
- **Monthly pricing:** use the commercial contract's monthly amount and unit.
- **Hourly pricing:** never use the employee's punches or invented attendance for the quantity. The quantity is the **contractual roster/required hours** for the period (`roster/required hours × commercial hourly rate`), recorded and archived as **`roster/required-hours based`**, never as `actual attendance based`.
- New commercial contracts are **not** forced to monthly pricing. Hourly is allowed as long as the quantity comes from the roster/required hours, not punches.

---

# PART I — FINDINGS

## 1. Summary of the study

1. **The rule is the customer's own.** «هذا إجمالي ساعات، مش من-إله... لأ، هو من دخول إلى خروج، زي البايوتايم، لأنه بالآخر بده يميّز بين الليلة والنهار، ويرجع على الروستر» (`docs/third-meeting/تحليل الاجتماع الثالث — 1 أيلول 2026.md:60`) ✓. PD-12, PD-108 and spec §2.11 already say so.
2. **Device paths already comply. Hours-only came in through the manual side, and became the default.** The server turns any `seconds` body into `times_unknown = true` (PD-207, `offline-capture.ts:322`) ✓. The producers are:
   - T-1 hours mode (the editor default), Ctrl+D and numeric paste;
   - T-2;
   - T-3;
   - T-10 offline;
   - T-5 timesheet hours columns.
3. **No real data is hours-only.** In tajwal_dev every untimed record (12,436 unflagged + 7 flagged) was seed-made, except one row typed in the UI. Every import-made record in dev and fresh is timed. PD-660 says the system is not in production.
4. **Payroll and billing price seconds only** (`money/payroll/run/inputs.ts:868-873`, `billing/classification/writer.ts`). Mandatory segments change no pricing formula, but they switch on rules that hours-only days bypass:
   - BR-5a midnight/public-holiday split;
   - the PD-661 overlap money gate;
   - write-time overlap refusal;
   - grace and lateness;
   - the geographic check;
   - `over_20h_span`;
   - signed-sheet clocks.
5. **The roster knows times.** Every `shift_type` has `window_start/window_end` (`0200_rostering.sql:109-121`), but the suggestion returns hours only (`roster-day.ts:182-193`, `suggest.service.ts:130`) ✓.
6. **The manual model today cannot express what D7 requires** [R]:
   - **24-hour shifts:** equal clocks are refused (`record.ts:294-300, :395-400, :547`; `paste.service.ts:155`; `T01/logic.ts:179`), yet R-12 coverage days run 06:00→06:00 (`0745:4-7, :685`).
   - **More than one manual interval per day:** one `manual_in_at/out_at` pair on the record.
   - **Device + manual on one day double-counts:** `record-upsert.ts:82-89` sums every pair, the synthesised manual pair included ✓.
   - Today the `seconds` arm silently covers these gaps.

## 2. How time is stored today

- **`punch_event`** = raw evidence (immutable). **`punch_pair`** = an interval (`in_at NOT NULL`; `out_at`/`duration_seconds` nullable, `0300:290-358`).
  - `pairing_method ∈ state_machine, roster_window, filo_row, filo_night_repair, manual, manual_pair, manual_completion, suggested, offline` (`0750:25-35`). `suggested` and `offline` have no writer.
  - A from-to correction marks earlier pairs `superseded_by_pair_id` and keeps them (`offline-capture.ts:651-658`). Superseded pairs and their events remain as evidence.
  - Unique `punch_pair_one_manual_per_person_start` on `(person_id, entry_date, in_at) WHERE in_event_id IS NULL` (`0300:370-372`) [r2]. **The schema already permits several manual pairs per day with distinct starts.**
- **`attendance_record`** = one row per `(person, contract, entry_date)`, carrying `device_seconds`, `payable_seconds`, `source_flag`, `times_unknown`, `manual_in_at/out_at` (one pair), `punch_pair_id`, `suggested_seconds`, `out_of_roster*`, and approval state.
  - Device records never set `punch_pair_id` (PD-239). Their pairs are joined by key.
  - Manual records set `punch_pair_id` and `manual_*` (`offline-capture.ts:336-393`).
- **Readers.** Most resolve times as `COALESCE(MIN(pp.in_at), ar.manual_in_at)` / `MAX(out_at)` by key. Some read `ar.manual_*` only [R]:
  - billing run snapshot (`billing/run/service.ts:302-305`);
  - write-time overlap (`manual-write-rules.ts:228-236`);
  - SS statement join (`payroll/ss/assessment.service.ts:201`).
- **Payable** = `roundSymmetric(device_seconds)` → grace (0-delta evidence row) → Σ adjustment deltas (`payable.service.ts:262-322`). Adjustments are deltas, so they survive clock corrections.
- **Day state already exists as a derived fact**: `present, absent, pending, rest, public_holiday, leave, exempt, not_rostered, not_employed, upcoming, not_assessed` (`packages/contracts/src/attendance/day-facts.ts:19-36` — the status vocabulary only; the `statusOf` walk is the api file) [r2].
  - `exempt` is returned whenever `contract.fingerprint_exempt` (`api/src/operations/attendance/facts/day-facts.ts:277-295`).
  - `pending` is held only by punch-keyed queue kinds (`PRESENCE_HOLDING_KINDS`, `api/src/operations/attendance/facts/day-facts.ts:85-90`).
  - **There is no work-suspension day state.** "Suspension" in the codebase means negative-net payroll suspension (`0731`-`0734`) [r2].

## 3. Producers of hours-only attendance

| # | Path | Driven by | Writes | Fate under D1–D7 |
|---|---|---|---|---|
| P1 | `POST /attendance/manual` with a `seconds` body (`manual-entry.service.ts:543` → `offline-capture.ts:297-493`) | T-1 hours mode (default, `T01MonthlyGrid.tsx:412`); T-2 inline and modal; T-3 | `times_unknown=true`, `device_seconds=typed`, `يدوي`, no pair | **Removed** (D1) |
| P2 | Same path with `accepted_suggestion: true` | T-1 Ctrl+D (`:786-796`); T-2 Enter on a prefilled row | Same, with `مقترح` | **Replaced** by an accepted suggested segment (D2) |
| P3 | Paste apply: numeric cell on a blank day (`paste.service.ts:795-803`) | T-1 paste | = P1 | **Refused**; segment cells only (D1) |
| P4 | Offline outbox `manual_entry` (`sync.service.ts:534-600`; PWA always `seconds`, `pwa/capture.ts:91`) ✓ | T-10 | = P1, with `captured_offline` | **Replaced** by offline segments (D1) |
| P5 | T-5 timesheet hours column (`timesheet-import.service.ts:428-437`) | T-5 «كشف دوام يدوي» (PD-588) | = P1 | **Refused** (D6) |
| P6 | `PUT /attendance/{id}` with `to_seconds` (`manual-entry.service.ts:732-814`) | T-1, T-2, T-3, T-8, T-16, paste over a record, T-5 update | Adjustment delta; times untouched | **Kept only** as a discretion or approved-reduction adjustment (D3) |
| S1 | Seed `p5/walk.ts:345-358` | dev seed | 12,287 `آلي` rows with no pair | Regenerate as device segments |
| S2 | Seed `p3/month.ts:830-837` | dev seed | ≈170 `مقترح` rows, unflagged, payable 0 | Regenerate as suggested segments |
| S3 | Seed `p3/historical.ts:200-268` | dev seed | 6 `times_unknown` witnesses | Remove (§19) |

Not producers: BioTime and FILO pairing, attribution, T-6 repair, the from-to PUT, out-of-roster acceptance, workflow actions. `مرحّل` has no production writer.

**Existing defect.** Device evidence meeting manual evidence on one key double-counts or mislabels:
- `device_seconds = SUM` over every non-superseded pair, the manual pair included (`record-upsert.ts:82-89`) ✓.
- On conflict the upsert keeps `يدوي`/`مقترح` and does not touch `times_unknown` (`:107-117`) ✓.
- There is no guard. T-6 then refuses the day (`punches.service.ts:551, :619`).

§15 is the target rule.

## 4. Consumers (what each reads, and what changes)

| Consumer | Uses instants | Today on an untimed day | Under the target |
|---|---|---|---|
| Payable (station D) | `in_at` for grace | Grace skipped (`payable.service.ts:177`) | Grace on every rostered day. It still uses override-blind `shiftWindowFor` (`:179`) [R]; fix in WS-C |
| Classification BR-5a split | yes | Not applied (`runner.ts:1336-1340`) ✓ | Applied on rostered days. Out-of-roster days stay unsplit (`:1339` needs a roster) [R] |
| PD-661 cross-contract overlap gate | yes | Cannot trip | Every day checked |
| Write-time overlap (`manual-write-rules.ts:222-288`) | `ar.manual_*` only | Never refuses hours-only | Must read **segments**, not `manual_*` |
| Person-day concurrency (`person-day.ts:790-813`) | yes | `day_sum_only` | `time_overlap` |
| Day facts / lateness (`api/src/operations/attendance/facts/day-facts.ts:306`) | yes | `no_arrival_time` ✓ | Assessed |
| Geographic (`alerts.service.ts:277-286`) | yes | `not_evaluated` | Evaluated |
| `over_20h_span` (`manual-entry.service.ts:448`) | yes | Never raised | Raised, but must not fire on an approved 24 h coverage day (§16) |
| BR-16 ceiling (`manual-entry.service.ts:734-741`) | `device_seconds` | Bypassed on `يدوي/مقترح` | Applied to the discretion adjustment on every source (§11 R8) |
| SS day count (`payroll/ss/assessment.service.ts:44-50, :194-205`) [r2] | no | `COUNT(DISTINCT entry_date)` of records with `payable_seconds > 0 OR roster_day_kind='work'`, so a typed zero on a work day counts. **A fingerprint-exempt person with no records has 0 days** | Separated from attendance records (§11 R10, §12 OD-2) |
| Payroll pricing | no | — | No formula change |
| Billing pricing; run candidates (`billing/run/service.ts:296-335`) | `ar.manual_*` only in the snapshot | Driven by `attendance_record` | Snapshot reads segments. **Exempt staff without records drop out of billing** (§12 OD-1) |
| `checkoutBandCrossCheck` | yes | Unwired (spec-only caller) ✓ | Follow-up, not in scope |
| Approval fingerprint (`sheet-fingerprint.ts:48-77`) | hashes `times_unknown`, `manual_*`, first-in/last-out | — | Version the fingerprint (v2 = segments). Keep v1 readable so stored approvals compare |
| Classification input hash (PD-631), billing snapshot | include instants | — | Segment-based inputs change hashes. Re-classify open periods once at cut-over; closed/proposed stay frozen |
| Roster-mismatch detector (PD-546) | `payable_seconds` | Exempt contracts not excluded (no `exempt` in `attendance/grid/*`) [r2] | Exclude exempt contracts (D4) |
| Pairing queue (`pairing.service.ts:377-407`) | — | Raises `unpaired_punch`/`orphan_out` for **every** person, exempt included (no exempt handling in `attendance/**` outside day-facts) [r2] | No exception for the exempt (D4); punches still kept and shown |

## 5. Screens today (one line each; detail in lane B)

- **T-1:** hours cell. F2 defaults to hours; من–إلى fields open blank and are hidden on `times_unknown`. Ctrl+D posts `seconds`; paste accepts numbers.
- **T-2, T-3:** hours inputs only.
- **T-4:** hours; «أول دخول» in the lateness detail; `day_sum_only` badge.
- **T-5:** BioTime/FILO/CSV punch imports (evidence) and timesheet `in+out` **or** `hours`.
- **T-6:** completes one missing side; typed instant composed in the browser (`T06PunchInspector.tsx:61-70`).
- **T-7:** queues, linking to T-1/T-6/T-8.
- **T-8:** hours from→to.
- **T-9:** prints الدخول/الخروج, «بلا أوقات» when null.
- **T-10:** hours (PD-297).
- **T-15** [r2]: punch-import column templates (`raw_badge`, `punch_datetime`, `punch_state`, `device_serial`, …; `T15ImportTemplates.tsx:67-69, :268`). These are **evidence** imports with no hours field, so **D6 does not touch T-15**.
- **T-16:** hours dialog on a returned sheet (`payable_seconds/3600`).
- **Portals** [r2]:
  - The client approval page (C-1/C-2 render `ClientApprovalPage`) shows workers and hours only (`ClientApprovalPage.tsx:54, :244`).
  - S-1 employee portal shows «الساعات المستحقة» from `payable_seconds` (`S01EmployeePortal.tsx:305-330`).
  - No portal shows clocks.

**Tests that pin hours bodies:**
- app: `t01.spec.tsx:927-940`, `t01-logic.spec.ts:156-240`, `t02-logic.spec.ts:118-195`, `t08.spec.tsx:665`, `t16.spec.tsx:596`, `pwa/degrade-not-refuse.spec.ts:240-257`
- e2e: `tools/e2e/actions/t2.ts:90-96`
- api [r2]:
  - 29 spec files send a `seconds`/`to_seconds` body (some legitimately, for discretion);
  - 24 mention `times_unknown`;
  - `fixtures/p3/attendance-records.ts` (untimed `آلي` at `:646`) has 16 direct importers (the critic counted about 56 transitively);
  - plus `fixtures/p7/engine-world.ts:370`, `invariants/inv-07.spec.ts:386`, `cases/d/d1-…:70`/d3, `test/perf/profitability.perf.ts`.
- Timesheet specs: `api/test/gates/p3/timesheet-imports.spec.ts`, `app/test/pages/t05.spec.tsx`, `timesheet-import-messages.spec.ts`, `a18.spec.tsx`.

## 6. Missing IN or OUT today

- **Device:**
  - A lone IN becomes `unpaired_punch`, with a roster `suggested_out` in its evidence. A lone OUT becomes `orphan_out` (`pairing.service.ts:377-407`).
  - No pair means no record, and the day is `pending` (PD-545).
  - T-6 completes the missing side (`manual_completion`, `مصلح`, PD-587/622).
  - Open pairs: none written, none in either DB ✓.
- **`suggested_out` is not reusable** [R]: it comes from `rostering_shift_windows()`, which is blind to boundary halves and transitions. It is picked `LIMIT 1` across contracts and frozen at import time.
- **Pairing is per import batch** (`cleaning/streams.ts:60-69`), so a night shift split across two files does not pair (inferred).
- **Manual:** half entries are refused, and there is no manual incomplete exception.

## 7. Roster time knowledge

- Shift windows exist for every shift type (dev 17, fresh 4).
- Every assigned work day has a shift (dev and fresh).
- Half days: `boundaryDayWindow()` (`cycle-expansion.ts:110-123`).
- Coverage-exception days carry their own window (0745).
- PD-118: `rostering_projection_walk()` is the **only** override-first precedence; derivations sit on top of it [R].
- No suggestion is possible for:
  - `double_shift` transition days;
  - authored days whose seconds ≠ nominal (dev 54);
  - work days with no shift type.

## 8. Docs that already disagree with each other

There are ten disagreements (lane D, D-1…D-10). Notable:
- **PD-12 vs PD-126/PD-140:** from-to only, vs a totals path.
- **`spec.md:481` vs implementation:** "T-2/T-3 from-to editing", but they are hours-only.
- **Spec §2.11 vs PRD/screens.md/code:** "F2 captures from and to", but the hours default.
- **Site wording vs record property:** surviving "totals-only site" wording vs the record property.
- **PD-240 vs PD-661/audit L4:** "no open pairs" vs "open pairs stay times-unknown".

The superseding PD closes all ten.

---

# PART II — PRODUCT DECISION AND PLAN

## 9. Target model

```
EVIDENCE (immutable)            punch_event (device, FILO, CSV)  ·  import staging rows
        │ pairing / repair / supervisor capture / suggestion acceptance
        ▼
SEGMENTS (approved attendance)  attendance_segment = complete IN→OUT, origin-tagged,
                                supersedable (never deleted), ≥1 per attended day
        │ Σ effective segments (non-overlapping)  → segment_seconds
        ▼
DAY RECORD                      attendance_record (person, contract, entry_date)
                                payable = round(segment_seconds) → grace → adjustments
        │
ADJUSTMENTS (separate)          attendance_adjustment: discretion ↑ · approved_reduction ↓
                                (grace = 0-delta evidence row)
DAY STATE (derived, no record)  present · absent · pending · rest · public_holiday ·
                                leave · exempt · not_rostered · not_employed · upcoming
```

**Two employee models (D4):**
- **Attendance-based:** segments → derived hours → classification → payroll and billing.
- **Fingerprint-exempt fixed pay:** no segment requirement. Day state is `exempt` (or leave/absence by explicit decision). Punches are evidence only.

## 10. Target data model

**Approach: evolve `punch_pair` into the segment table rather than add a parallel table.**
- It already is an interval with `in_at`, `out_at`, `entry_date`, `duration_seconds`, method, supersession, contract and person.
- Every reader already resolves times from it by key.
- A second table would create two sources of truth.
- The conceptual name in docs and contracts is **attendance segment**. A physical rename is optional, and deferred.

**`punch_pair` → attendance segment** (migration in WS-B; it also re-comments the two applied migration files named below — **comments only, an applied migration file is never edited**):

- `0103_identity.sql:86-88` — `person.fingerprint_exempt`, whose «Attendance is still captured for these people» is superseded by R9.
- `0300_attendance_ingestion.sql:303-304` — the `punch_pair.entry_date` comment, amended by R1's shift-grouping rule.

| Change | Why |
|---|---|
| `out_at`, `duration_seconds` **NOT NULL** (no open segments; none exist today) | D7: an incomplete punch is evidence, not a segment |
| New `origin` column (`device`, `device_repaired`, `supervisor_typed`, `roster_suggestion_accepted`), derived from `pairing_method` for existing rows | D2: the source must be explicit per segment. `pairing_method` stays as the *how* (state_machine, filo_row, manual_completion, …). `origin` is the *who vouches* |
| Use the existing `pairing_method = 'suggested'` value for accepted suggestions (no writer today) | D2 |
| New `accepted_by`, `accepted_at` (NOT NULL when origin = `roster_suggestion_accepted` or `supervisor_typed`); `suggested_in_at`, `suggested_out_at` (what the roster proposed) | D2: audit of acceptance and of edits made to the suggestion |
| Unique `punch_pair_one_manual_per_person_start` stays; it already allows several typed segments per day | D7 split shifts |
| New `held_by_item_id` (nullable FK to `review_queue_item`). A **held** segment is stored evidence that does not count and is not effective | §15 / L-1: a device segment that collides with any effective non-device segment (accepted suggestion, typed, repaired) must be **stored, never refused** (evidence is never dropped), yet must not count twice and must not change pay until reviewed |
| New `resolved_by`, `resolved_at`, `resolution` on the `segment_conflict` item payload (`adopt_device` / `keep_approved` / `edited`), plus an audit event | L-1: the change to approved attendance is visible, reviewed and archived |
| New exclusion constraint: effective segments of one person must not overlap in time (`EXCLUDE USING gist (person_id WITH =, tstzrange(in_at,out_at,'[)') WITH &&) WHERE employment_contract_id IS NOT NULL AND superseded_by_pair_id IS NULL AND held_by_item_id IS NULL`), **DEFERRABLE INITIALLY DEFERRED** to match §15. `btree_gist` is already installed (`0001_extensions.sql`) | §15: double counting is made impossible at the DB, not only in code. Writers place a colliding device segment as held *before* insert, so an import never fails on the constraint. Cross-contract overlap is the same predicate; PD-661 stays as the money gate for legacy rows |
| CHECK `out_at > in_at`, and `duration_seconds = out_at − in_at` (exists); 24 h allowed (86,400 s) | D7 24-hour shifts |

**`attendance_record`:**

| Change | Why |
|---|---|
| `device_seconds` → meaning becomes **Σ effective segment seconds** (rename to `segment_seconds` optional, deferred) | One evidence base for every origin |
| `source_flag` becomes **derived** from the effective segments: any `roster_suggestion_accepted` → `مقترح`; else any `supervisor_typed` → `يدوي`; else any `device_repaired` → `مصلح`; else `آلي`. Per-segment origin is the truth and is shown | FR-ATT-11 kept; D2 visibility |
| `manual_in_at`, `manual_out_at`, `punch_pair_id`: **frozen** (no new writes), kept readable for legacy, then dropped in WS-G | One interval per record cannot hold split shifts |
| `times_unknown`: **no new `true`** (BEFORE INSERT/UPDATE trigger rejects `true` on insert and any false→true), kept readable, dropped in WS-G | D1. Not a `NOT VALID` CHECK [R] |
| `suggested_seconds`: frozen; superseded by segment `suggested_in_at/out_at` | D2 |
| New deferred constraint trigger: an attendance record must have ≥1 effective segment, unless the row predates the cut-over **or** is a PD-619 re-attribution shell (the record kept at zero when its last pair moves to another contract, `record-upsert.ts:131-147`). Mark such shells `voided_by_reattribution`; they never count as attendance, presence or SS days | D1, D5 (no zero-hour records) |
| `payable_seconds` unchanged (derived) | — |

**`attendance_adjustment`:**
- `kind ∈ grace (0-delta), discretion (↑, ceiling + note), approved_reduction (↓, reason + approver)`.
- `correction` is **retired for new rows**: corrections of *what happened* are segment changes.
- `repair` stays for legacy reads.

**`review_queue_item` kinds:**
- Keep `unpaired_punch`, `orphan_out`. **There is no `stray_in` kind** — a lone IN is raised as `unpaired_punch` (R6).
- Add **`segment_conflict`** (§15). It is **not** presence-holding: the day stays `present` on its approved segments, so pay is unchanged.
  - It is **critical**.
  - Money effect is scoped to the person (§15.4): the person's payslip is halted, the record's billing lines are held, and close for the department-month is blocked until resolution. It does not use the whole-run PD-661 gate.
  - It is part of fingerprint v2, so an approved sheet is visibly re-opened.
- No manual incomplete kind (OD-3).

**Day state (D5):**
- No new table. `day-facts` already derives the states.
- What changes is that **no attendance record is ever created to express a state**. Absence comes from absence-policy decisions; leave, holiday, rest and exempt come from their own sources.
- Work suspension has no day state today. **Out of scope** (OD-4, §23.3).

**SS day source (OD-2):** `ssDayCount` reads segments (attendance-based) or day state (exempt), §12.3. No new table.

**Billing (OD-1, OD-7):** fixed-pay exempt contracts are excluded from attendance-driven labour lines and billed by `lump_sum`, `fixed_staff` (person-level monthly item) or `roster_required` (hourly price × المطلوب), per the commercial contract (§12.4, R13).

## 11. Superseding product decision (landed 2 Oct 2026 as PD-673)

> **PD-673: Attendance is complete IN→OUT segments; hours are derived; typed totals are not attendance.** *Owner, 2 Oct 2026 (D1–D7, OD-1…OD-7, L-1); study `docs/plans/attendance-in-out-model-study.md` rev 5.*
>
> **R1 — Segments.** An attendance-based contract's attended day is one or more complete segments `[in_at, out_at)` on the contract. Effective segments of one **person** never overlap, across all their contracts (R7). A segment may cross midnight and may last up to 24 h; the only spelling of a 24 h segment is equal clocks plus `ends_next_day = true` (the equal-clock refusals in `packages/contracts/src/attendance/record.ts` and T-1/paste/T-6 validators are amended to accept that form and nothing else). A segment's `entry_date` is set by the one shift-grouping rule of §16 (the roster day whose window, widened by `grace_policy.shift_grouping_tolerance`, holds the IN; else the previous segment's day when the IN is within `grace_policy.split_break_max` of its OUT; else the Amman date of the IN). This amends BR-5's "date of the first entry punch" for segments after the first, and the `punch_pair.entry_date` column comment (`0300_attendance_ingestion.sql:303-304`) is re-commented by the WS-B migration. A segment's `origin` is one of `device`, `device_repaired`, `supervisor_typed`, `roster_suggestion_accepted`, derived as in §10, and is shown wherever the segment is shown. A fixed-pay exempt contract needs no segments (R9); a PD-619 re-attribution shell has none and is not attendance (R10).
>
> **R2 — Evidence is immutable.** No path deletes a `punch_event`, a `punch_pair` or a raw import row, and no write changes a punch's instant (`punched_at`). What may change on a punch is its interpretation — attribution (resolution, merge, re-attribution) and cleaning state (`kept`, `collapsed_duplicate`, `discarded_noise`) — through the existing column grant, and de-duplication is a state, never a deletion. A correction of what happened supersedes a segment (`superseded_by_pair_id`); the superseded segment and its events stay readable as evidence.
>
> **R3 — Derived hours.** `device_seconds` (renamed `segment_seconds` only in WS-G) is Σ **effective** segments — attributed, `superseded_by_pair_id IS NULL`, `held_by_item_id IS NULL`. `payable_seconds` = rounding → grace (0-delta evidence row) → Σ adjustment deltas, written only by the payable layer under PD-110's recompute guard (`0301_attendance_record.sql:359-366`), which is inherited. The one place an hour figure is typed is the adjustment layer (R8), which writes a delta and never an attendance time.
>
> **R4 — No totals.** No API, screen, paste, import, offline command, seed or job creates or changes attendance **times** from an hour total; times come only from segments. `times_unknown` is never set `true` by any product path after cut-over: a BEFORE INSERT/UPDATE trigger refuses `true` on insert and any `false → true`; legacy rows keep updating freely and convert in place when segments are saved. Legacy rows stay readable (day-sum fallback, «بلا أوقات», legacy T-9 print) until WS-G. The only post-cut-over writer of a `true` is the §19 legacy unit witness, behind a test-only setting.
>
> **R5 — Suggestions.** The roster may suggest segments. Suggested segments come from one dated derivation built on the existing window resolution `rostering_shift_windows()` (`0745_roster_coverage_exception.sql:692`) — never a second implementation of the override-first precedence (PD-118) — and only on a contract-day whose `rostering_day()` `day_kind` is `work`, the same gate `rostering_suggested_seconds()` applies (`0299_rostering_day_grain.sql:104-110`): rest, public holiday, `not_rostered` and `not_employed` get no suggestion. Coverage-exception days use their own window (24 h included). Where no window resolves (for example a work day with no shift type, a boundary half with no handover, or windows that disagree across the person's contracts) the suggestion is null with a reason, and the day needs typed segments; the WS-A derivation spike fixes the exact list, including double-shift transition days. Acceptance requires the submitted segments to equal the server's fresh suggestion at submit time; equality gives `roster_suggestion_accepted`, any difference gives `supervisor_typed` with a mandatory reason (PD-586 as amended). An accepted segment records `accepted_by`, `accepted_at` and the `suggested_in_at`/`suggested_out_at` shown. A suggestion is never device evidence.
>
> **R6 — Incomplete evidence.** IN-only or OUT-only evidence is never a segment and never paid. A lone IN (including a check-in displaced mid-stream) raises `unpaired_punch`; a lone OUT raises `orphan_out` — there is no `stray_in` kind. The day follows the live `absence_policy.incomplete_day` (`pending` by default, `absent` where a site set it). It is completed only by a T-6 repair that types the missing instant (`device_repaired`), keeping the real punch, within `max_span_hours` (24 h where the roster window is 24 h). In a closed or proposed month the repair is refused (PD-565): the evidence stays, closed pay never changes, and it surfaces as a post-close difference through the existing فروقات controls.
>
> **R7 — No double counting; late evidence is reviewed, never silent.** Effective segments of one person never overlap: a `DEFERRABLE INITIALLY DEFERRED` exclusion constraint over attributed, non-superseded, non-held segments (`employment_contract_id IS NOT NULL AND superseded_by_pair_id IS NULL AND held_by_item_id IS NULL`), so unattributed evidence, rerun, reprocess and merge never trip it; the held-or-effective decision is taken in `upsertAttributedRecord` under a per-person lock before the constraint is reached. A device segment that overlaps an effective segment of any origin — after cleaning de-duplication, including a residual overlap with another device segment — is stored **held** (kept, never counted, never summed) and opens a critical `segment_conflict` item; it never supersedes automatically. While the item is open the record's effective segments and payable are unchanged, and the money effect is person-scoped (§15.4): that person's payslip is persisted **halted** (paid nothing in that run until resolution), the record's billing lines are held, and close for the department-month is blocked; the whole-run PD-661 gate is not used. A typed or accepted segment that overlaps an effective device segment is refused (409, «استخدم T-6»): **this amends PD-256/PD-618/PD-619 — a from-to correction no longer supersedes device segments**; superseding device evidence is a T-6 act only. Resolution is one audited act: adopt device (supersede, recompute, reclassify, approval restart per PD-658), keep approved (reason mandatory; device stays held and visible), or edit (R8 applies). In a closed or proposed month a late device punch stays unattributed evidence and becomes a post-close difference, never a `segment_conflict` (PD-565). A fixed-pay exempt contract never gets a `segment_conflict`, halt or hold from its stray punches (R9).
>
> **R8 — Adjustments are separate.** Hour changes that do not change what happened are adjustments: `discretion` (raise; BR-16 ceiling `grace_policy.discretion_ceiling_hours` measured above the day's effective segment seconds, and a note) and `approved_reduction` (reduction; reason and approver). **This supersedes PD-615 and amends PD-270: the ceiling and note apply to a raise on every origin, including `supervisor_typed` and `roster_suggestion_accepted`; a raise is no longer a `correction`.** `correction` is retired for new rows; corrections of what happened are segment changes. A segment edit that lengthens time beyond its evidence (the device span, or the originally accepted or typed segment) is refused and must be a `discretion`. No adjustment may be posted on a record with an open `segment_conflict` (409); a resolution that changes the effective seconds re-checks existing discretions against the new base and is refused while one would exceed the ceiling, until it is revised. Adjustments stay signed deltas that survive clock corrections.
>
> **R9 — Fingerprint-exempt.** Exempt means pay that does not depend on time attendance, tested by one dated, per-contract predicate `isFixedPayExempt(contract, date)`: the person is flagged exempt **and** `employment_contract.pay_rate_kind = 'monthly'` **and** the `fingerprint_exempt_policy` resolved on that date is `fixed_salary_no_premiums` (§12.0). A contract that passes has no segment requirement: nothing — no segment, record or `times_unknown` — is created to compensate for a missing punch, and missing punches raise no incomplete exception for it. Pairing has no contract, so it skips `unpaired_punch`/`orphan_out` only when **every** live contract of the person on the punch date passes; otherwise the item is raised. Punches the person makes are stored and shown as evidence and never priced. Its day state keeps PD-545's precedence — `not_employed`, then `public_holiday`, `rest`, `leave`, then `exempt` on a work day — with one change: `isFixedPayExempt` is evaluated **before** `not_rostered`, so an unrostered employed day of a passing contract is `exempt`. A flagged person whose contract fails the predicate (daily/hourly pay, or a non-fixed policy) is a configuration conflict: attendance-based until corrected, refused at write time and listed by the data-quality check (§12.0b). Billing follows the commercial contract (R13); SS days come from day/entitlement state (§12.3). The WS-B migration re-comments `person.fingerprint_exempt` (`0103_identity.sql:86-88`), whose «Attendance is still captured for these people» is superseded.
>
> **R10 — Day states, not zero records.** Absence, leave, rest, public holiday and exempt are day states. No attendance record is created to express a state and no typed zero is attendance. A record whose segments exist but whose payable an adjustment reduces to 0 is a reduced day, not a state, and still counts where it counts today (§12.3a). Every consumer of zero-hour records reads day state, the roster or segments instead **before** typed zeros stop; the known consumers are the SS day count (§12.3) and the unworked-public-holiday allowance in classification and billing (§12.4b), and the cut-over (WS-F) is gated on the WS-A inventory proving there is no other. No active, entitled employee loses SS days and no client loses a holiday line; pre-cut-over rows keep today's counting. Witnesses: a per-person SS before/after report and a holiday-line reconciliation per commercial contract.
>
> **R11 — Timesheets.** An attendance timesheet row is `employee_number, date, in, out`, plus `out_date` or `ends_next_day` for a midnight-crossing or 24 h segment, plus an optional reason. One row is one segment; several rows for one employee-day form a split shift, so the duplicate key becomes `(employee, date, in)`. Hours-only files are refused at mapping, and a row that resolves to fewer than two clocks is rejected (`invalid_time`), never written as an empty manual entry. The import keeps writing through the one manual-write service. Punch-import templates (T-15) and BioTime/FILO/CSV evidence imports are unaffected.
>
> **R12 — History is not attendance.** No historical period and no source holding only hour totals or money is converted into attendance records or given invented IN/OUT (OD-5). Pre-cut-over rows stay as they are and are never re-timed. Migrating hour-total or money history into a payroll / opening-history path is deferred (§23.3, no workstream in this plan); until it exists, such data is not imported as attendance. Manual capture is always complete segments; no path creates a payable IN-only record (OD-3).
>
> **R13 — Exempt billing quantity.** Salary and client billing are separate. For a fixed-pay exempt contract the commercial contract decides, attendance never does: (1) a monthly price bills the existing `lump_sum` line; (2) a person-level monthly price bills a new `fixed_staff` line, reachable only through an explicit person-level marker on the price-list item, never inferred from `uom = 'month'`; (3) an hourly price bills a new `roster_required` line whose quantity is المطلوب from the rostering projection (`face = 'billing'`, read inside the billing run's transaction) over the contract's employed **work** days only — rest and public-holiday days contribute nothing whatever their roster source — minus leave days (paid and unpaid, subtracted over the per-day breakdown because the projection is not leave-aware), × the commercial hourly rate resolved with a `uom = 'hour'` filter; basic hour class, never overtime, never `roster_hours`. Public holidays and rest are billed as `holiday_unworked` / `rest_pay` lines computed by the `roster_required` source itself, gated by the client's holiday recognition and `bills_rest_pay`. Each such line stores `classification_source = 'roster_required'` and a new `billing_line.quantity_basis = 'roster_required_hours'` (WS-F migration), never `actual_attendance`, and the run snapshot keeps the projection hash and per-day breakdown. No punch, segment or invented attendance ever sets an exempt billing quantity (OD-7). A configuration-conflict contract is billed from attendance.
>
> **Supersedes:** PD-126, PD-140, PD-207, PD-297, PD-615; PD-271's zero-create half; PD-588's `hours` column. **Amends:** the list in study §13, plus PD-256/618/619 (R7), PD-270 (R8), PD-545 (R9 ordering), PD-586 (R5). **Closes** the ten doc disagreements in study §8.

## 12. Fingerprint-exempt employees: payroll, billing, SS, attendance

All owner questions are closed (§0.1, §0.2). This section turns OD-1, OD-2 and D4 into concrete changes.

### 12.1 Attendance
- **Requirement:** no segments are required.
- **Day state:** PD-545's precedence — `not_employed`, then `public_holiday`, `rest`, `leave`, then `exempt` on a work day — with one change (R9): `isFixedPayExempt` is evaluated **before** `not_rostered`, so an unrostered employed day of a passing contract is `exempt` (`statusOf`, `api/src/operations/attendance/facts/day-facts.ts:277-295`).
- **Queue:** pairing has no contract yet (`pairing.service.ts:358-399`). It skips `unpaired_punch` / `orphan_out` only when **every** live contract of the punch's person on the punch date passes `isFixedPayExempt` (§12.0). If any contract is attendance-based (including a configuration conflict), the item is raised. This is implementable in pairing and matches OD-6. Today it does, because `attendance/**` has no exempt handling outside day-facts [r2].
- **Roster mismatch:** the detector (PD-546) excludes exempt contracts.
- **Screens:**
  - T-1/T-2/T-3/T-10 show exempt rows as «معفى من البصمة», with nothing to fill and no suggestion offered.
  - Ctrl+D skips them.
  - T-4/T-6 show any punches and pairs they made as evidence.
- **Segments are allowed but optional.** An exempt person's real punches may still pair into device segments (evidence). Those segments never drive pay and never create an exception when absent.
- **Do not create anything to compensate:** no segment, no record, no `times_unknown`.
- **Leave, absence and suspension stay separate decisions.** Suspension is out of scope (§23.3).

### 12.0 One exempt predicate [rev-3 review]

"Fingerprint-exempt" in the code is **not one rule**:
- `person.fingerprint_exempt` is an **undated person flag** (`0103_identity.sql:48`, `api/src/operations/attendance/facts/day-facts.ts:133`).
- Fixed pay applies only when that flag is set **and** the resolved `fingerprint_exempt_policy` is `fixed_salary_no_premiums` (`payroll/run/compute.ts:419-421`) ✓.
- The policy defaults to `standard`, which pays from classified attendance (`rules/templates/fingerprint_exempt_policy.ts:8-14`).
- In dev, all 12 policy rules are `standard`. The 16 exempt persons include 5 يوميات, 2 شفتات and 1 مقطوع contract.

**Plan rule (OD-6):** every exempt-aware path (payroll, day state, the pairing queue, the roster-mismatch detector, SS, billing, screens) uses **one** predicate:
- `isFixedPayExempt(contract, date)` = `person.fingerprint_exempt` **AND** the contract's `employment_contract.pay_rate_kind` = `monthly` (NOT NULL on every contract, `0103_identity.sql:157`; `مقطوع` included; `شهري`/`شفتات` require `monthly` per `packages/contracts/src/common.ts:177-181`) **AND** the resolved `fingerprint_exempt_policy` on that date is `fixed_salary_no_premiums`.
- The resolved rule is dated, which gives the dating the person flag lacks.
- The predicate is per **contract**: a person flagged exempt who holds a monthly contract and a يوميات contract is exempt on the first and attendance-based on the second.

**Configuration conflict (OD-6):** the flag is set but the predicate fails, because the contract is يوميات/hourly, or monthly under a non-fixed policy. Such a contract is **attendance-based**:
- segments are required;
- missing punches raise the normal exceptions;
- pay follows its policy;
- billing comes from attendance.

It is reported as a data-quality item until corrected. Dev today: 16 exempt persons, all under `standard`, including 5 يوميات, 2 شفتات and 1 مقطوع contracts. All of them are conflicts until the policy and pay kind are fixed.

### 12.0b Validation and data remediation (OD-6)

**Prevent (write-time validation, WS-X):**

| Write | Refusal |
|---|---|
| E-2 setting `fingerprint_exempt = true` on a person with any live contract whose pay rate kind is not `monthly` | 422 «الإعفاء من البصمة يتطلب أجرًا شهريًا ثابتًا» |
| E-3 creating or amending a contract to يوميات/hourly (or a non-monthly `مقطوع` rate) for a person flagged exempt | Same 422, unless the amendment also clears the flag |
| A-9/A-10 rule saving a `fingerprint_exempt_policy` of `standard` that targets the `fingerprint_exempt` cohort | Warning plus a mandatory reason, because it creates conflicts for every flagged monthly contract |
| Template seeding | `fingerprint_exempt_policy` for the exempt cohort seeds as `fixed_salary_no_premiums` (template v2 allows it). The `standard` default stays for everyone else |

**Detect (data-quality report, WS-X):** a daily data-quality check, and a section in the existing data-quality / T-7 surfaces, lists every contract where the flag is set but the predicate fails, with the reason:
- `pay_not_monthly`;
- `policy_not_fixed`;
- `policy_missing_on_date`.

The same list is a WS-F census gate.

**Remediate (WS-F, ask the owner before touching any live data):** for each conflict, HR either clears the flag (the person is attendance-based), or moves the contract to monthly fixed pay and the cohort to the fixed policy. No automatic conversion, no back-dated pay change. In dev and seed data, regenerate the exempt cohort as monthly + fixed policy, plus one deliberate conflict fixture for the report.

### 12.2 Payroll — dependencies to change (rev-3 review corrected "no dependency")
- **No change needed:**
  - the run population comes from `employment_contract` (`money/payroll/run/inputs.ts:453`), not from attendance;
  - the fixed path pays `basic = salary` with documentary hours (`payroll/evaluator.ts:59-90`);
  - an exempt contract with no records creates no classification gap.
- **To change, in WS-X (exempt correctness):**
  1. **Predicate:** use `isFixedPayExempt` (§12.0).
  2. **Partial months:** the fixed path ignores employed days. A mid-month hire or leaver gets a full month (`evaluator.ts:59-72`). Apply the same employed-days proration the `شهري` path uses.
  3. **Leave:** paid leave adds `leave_pay` **on top of** the fixed salary, so it is paid twice. Unpaid leave and explicit absence deduct nothing, and no deduction line type exists. Follow the existing monthly-contract treatment: paid leave is inside the salary; unpaid leave or absence decisions deduct.
  4. **General allowance:** it pays exempt slips 0, because worked days ÷ pattern days are read from classification or records (`allowances/support.ts:127-173`). For fixed-pay exempt, use entitled days from day state.
  5. **Stray device segments** of a fixed-pay exempt person never feed classification for pay. They are evidence only, which avoids hourly or OT pay from stray punches under any policy.
- **Exempt يوميات/hourly contracts** are configuration conflicts under OD-6. The fixed path must never run for them. Today it would pay one day's `pay_rate` for the month (`compute.ts:419-421` with a يوميات contract). The predicate's pay-kind clause closes this.
- **No invented attendance:** neither the fixed path nor any allowance creates attendance records, classification rows or segments for an exempt contract; entitled days come from day state.
- **Duplicates detector** (`duplicates/detector.ts:29-32`): it flags equal payable seconds on one date across contracts. Rebase it on segment overlap so legitimate split shifts across contracts do not trip it.

### 12.3 Social security — dependency to change (WS-F)
**Today** [r3]: `days = COUNT(DISTINCT ar.entry_date)` of attendance records with `payable_seconds > 0 OR dc.roster_day_kind = 'work'` (`payroll/ss/assessment.service.ts:194-205`).
- `شهري`/`شفتات`/`مقطوع` contracts are covered **except** in the hire month when `days < first_month_threshold` (16) (`:452-466`).
- Under `distinct_days_only` (or for other types), `days` is compared with `day_threshold` (`:467-472`).
- Consequence today: an exempt new hire with no records has `days = 0`, so they are **not covered in the first month**. Under `distinct_days_only` they are never covered.

**Target:** one function `ssDayCount(person, month)` = the number of distinct dates that satisfy either:
- **(a) attendance-based contract:** at least one **effective segment** on the date AND (`payable_seconds > 0` OR roster day kind = `work`). This preserves today's INV-7 G4 meaning: a day the worker attended but was reduced to zero still counts on a work day.
- **(b) fixed-pay exempt contract:** every employed day (rest days and public holidays included), except unpaid leave. Today an exempt person's rest days count when they punched; (b) must never count fewer. Day-facts keeps `not_employed` first (`api/src/operations/attendance/facts/day-facts.ts:283-293`), then evaluates `isFixedPayExempt` before `not_rostered`.

It replaces the record count at `:194-205`. The day state comes from `day-facts` (one implementation, no second walk).

**Corrections from the rev-3 review:**
- **Pre-cut-over rows keep today's rule.** Today a typed zero on a work day counts (`:47-49`). Dev has 12,287 seed «آلي» rows, 140 «مقترح» zero work-day rows (105 people) and 7 legacy rows that count today but have no segment. The witness is therefore "no SS outcome changes **for post-cut-over data built as segments**", plus a per-person before/after report.
- **Attendance-based (a) also counts entitled non-attended states.** It counts approved **paid** leave and public holidays where the SS policy treats them as SS days, so no entitled worker loses days. The list of counted states is a policy parameter, defaulting to what BR-9b already implies.
- **Day-facts fixes needed for (b):**
  - it returns `not_rostered` before `exempt` (`api/src/operations/attendance/facts/day-facts.ts:286-293`); 2 of 11 live exempt July contracts have no roster, so they get 0 days. Evaluate `isFixedPayExempt` first;
  - `leave` does not distinguish paid from unpaid. Expose the leave type's paid flag;
  - an "explicit absence" decision for an exempt person has no source today. Until one exists, exempt days are never reduced by absence. Suspension is out of scope (§23.3).

`statement_ids` (`:201`) currently joins `ar.punch_pair_id` and is empty for device days [R]. Rebase it on segments at the same time.

**Witnesses (WS-A, red first):**
- an exempt hire in their first month with no punches is covered;
- under `distinct_days_only`, an exempt employee counts their entitled days;
- an attendance-based worker with a segment reduced to 0 on a work day still counts;
- abolishing typed zeros changes no SS outcome for any dev person (before/after report in WS-F).

### 12.4 Billing — dependency to change (WS-F)
**Today** [r3]:
- Labour lines are built from `attendance_record` → `billing_classification` (`billing/run/service.ts:296-335`), one hourly line per person (`0703:150-158`, `uom = 'hour'`).
- A `lump_sum` line exists per **commercial contract × price-list item × period** with `uom = 'month'` (`0703:160-164`, unique `billing_line_one_lump_sum` `:216`).
- No per-person monthly labour line exists.
- So an exempt employee with no records is not billed. An exempt employee with stray device segments would be billed **hourly** from those segments, which is also wrong under OD-1.

**Target:**
- Billing never derives a fixed-pay exempt employee's charge from attendance.
- The commercial contract's own terms decide:
  1. **Covered by a monthly item** (the existing `lump_sum` / `uom = month`, one line per contract × item × period, `run/service.ts:1904-1951`): unchanged, and it needs no attendance.
  2. **Billed per person per month:** only via an **explicit person-level marker** on the price-list item, never inferred from `uom = month`. A monthly item for a billing title is already a `lump_sum` today, so inferring would double-bill [rev-3 review].
     - Prerequisite: the rate resolver gains a `uom = 'hour'` filter for attendance lines. Today it never checks the unit (`rate-resolver.ts:330-347, :424-434`), so a monthly cell could be used as an hourly rate.
     - A new `fixed_staff` source then needs: a line-kind CHECK and subject rules (`0703:54-56, :143-167`), a unique index per (contract, item, person, period), membership in the void-on-rerun list (`run/service.ts:940`), and a corrections path (the detector handles attendance lines only, `detector.ts:193, :1219`).
  3. **Billed hourly** (the price-list cell for the exempt person's title is per hour), **OD-7 / R13**: a new source `roster_required` produces, per active fixed-pay exempt contract and period:
     - **quantity** = `required_hours` (المطلوب, PH-exclusive) from the rostering projection (`GET /required-hours`, `operations/rostering/projection.controller.ts:34`; PRD-INV-2), with `face='billing'`, read inside the billing run's transaction.
       - It is restricted to the contract's employed days, and excludes leave days (paid and unpaid), exactly as an attendance-based worker on leave produces no billable line. If a commercial contract states otherwise, its terms win.
       - The projection is **not leave-aware**: its absence source is the `NoAbsences` placeholder (`projections/read.ts:160`). So the source subtracts leave days over the per-day breakdown itself (WS-F).
     - **rate** = the commercial hourly rate, resolved with the `uom = 'hour'` filter;
     - **hour class** = basic;
     - no overtime, ever, because there is no attendance;
     - **public holidays and rest:** payroll's fixed path emits only `basic` (`evaluator.ts:59-72`), and payroll computes holiday/rest only for non-exempt شهري contracts (`compute.ts:422, :617`). So the `roster_required` source runs the holiday and rest calculators itself, per date, gated by the client's holiday recognition and `bills_rest_pay`, and emits `holiday_unworked` / `rest_pay` lines. Otherwise recognised holidays would drop off exempt invoices.
     - **Never `roster_hours`** (PH-inclusive): substituting it would bill public holidays twice and break PRD-INV-22.
     - **Line provenance:**
       - `classification_source = 'roster_required'` (a new value beside `none`, `packages/contracts/src/billing/enums.ts:132`);
       - `quantity_basis = 'roster_required_hours'`;
       - a snapshot of the projection version / `roster_version_hash` and the per-day breakdown in the run input snapshot, so a re-run can explain the number.
     - **Invoice label:** «حسب الساعات المطلوبة في الروستر — ليست حضورًا فعليًا».
     - It needs the same line-kind CHECK, subject rule, unique index, void-on-rerun membership and corrections path as `fixed_staff`. Corrections compare against a fresh projection, not attendance.
  4. **Not billable:** no line.
- **Exclusion placement:** exempt contracts are excluded in `loadAttendance` (`run/service.ts:288-342`), **before** the approval, overlap and classification gates. Stray records of an exempt person therefore can never refuse a run.
- **Rollout:** the exclusion is applied **per commercial contract, together with its replacement** (1 `lump_sum`, 2 `fixed_staff`, or 3 `roster_required`). It never lands alone and never ahead of WS-F, or open periods would silently lose lines on rerun.
- **Profitability** (`profitability/service.ts:905-925`) counts all live billing-classification hours as delivered. Exclude fixed-pay exempt hours there too.
- The WS-A spike lists, per commercial contract, how titles held by exempt staff are priced (monthly, person-level or hourly), so each contract gets the right replacement.
- **No invented attendance in billing:** none of the three sources creates or reads attendance records, classification rows or segments for a fixed-pay exempt contract. A configuration-conflict contract (§12.0) is billed from attendance like any attendance-based worker.
- Amend PRD §1279's "it feeds billing" to "billing follows the commercial contract's terms".

### 12.4b Public-holiday allowance depends on zero-hour records [rev-3 review, blocker]
- Classification gives the unworked-holiday allowance only to a record with `actual = 0` on a `public_holiday` roster day (`api/src/operations/classification/sources/roster-comparison.ts:66`) ✓.
- Billing reads holiday dates from those dated rows (`payslip-line.reads.ts:208-235`). With no row it writes no `holiday_unworked` line (`run/service.ts:1785, :1817`).
- Payroll is unaffected: it rebuilds missing days from the roster (`inputs.ts:1221-1232`).
- In dev, all 75 holiday-allowance days sit on zero-hour records.
- **R10 would silently stop holiday billing.**
- **Fix (WS-F, before the zero records disappear):** billing takes holiday dates from payroll's per-date holiday computation (`compute.ts:459-464`), or classification emits roster-day rows for unworked public holidays without an attendance record, for attendance-based contracts only. A fixed-pay exempt contract never gets classification rows (§12.2); its holiday billing is computed by the `roster_required` source (§12.4). The same applies to any other consumer of zero-hour rows found in the WS-A inventory.

### 12.5 Closed items from rev 2
- **OD-3:** no manual IN-only path. §17 states only device incomplete evidence.
- **OD-4:** backlog item in §23.3.
- **OD-5:** R12; history goes through migration / opening history (§23.3).

## 13. PDs and specs to supersede or amend

**Supersede:**
- PD-126 (owner decision of 4 Sep, now reversed by the owner) and STATUS items 31-32;
- PD-140; PD-207; PD-297;
- PD-271 (zero-create half); PD-588 (`hours` column); PD-615;
- spec §2.8 "two write paths" (`spec.md:361`); spec §8 deviation row (`:526`);
- gate rows `:59` second half, `:110`, `:123`;
- QA M4-R-G2, M4-R-G6, M4-R-O3 hours mode.

**Amend:**

| Item | Amendment |
|---|---|
| PD-12 / PD-108 | Manual capture = one or more segments; 24 h allowed |
| PD-118 | Suggested segments are a derivation of the walk |
| PD-182, PD-306, PD-308 | Offline revalidation compares suggested segments; the slice hash covers segments |
| PD-198, PD-240, PD-661, audit L4 | Day-sum fallback for legacy rows only; open segments cannot exist |
| PD-199, PD-208, PD-215 | Evidence fields and wording |
| PD-206 | `origin` column beside `pairing_method` |
| PD-209 | Body shapes = segments |
| PD-239 | Unchanged unless WS-G drops `punch_pair_id` |
| PD-256, PD-618, PD-619 | **A from-to correction no longer supersedes device segments at all**; superseding device evidence is a T-6 act only (R7) |
| PD-269, PD-270 | Paste creates from segment cells; numeric cells → discretion only. A raise is a `discretion` on **every** origin, including `supervisor_typed` and `roster_suggestion_accepted`, and is no longer a `correction` (R8) |
| PD-290 | Slices inherit segments |
| PD-545 | Unchanged for punch-keyed kinds; `segment_conflict` is explicitly **not** presence-holding (the day stays present on approved segments). `isFixedPayExempt` is evaluated **before** `not_rostered` (R9) |
| PD-546 | Exclude exempt contracts |
| PD-661 | Unchanged as a whole-run gate for cross-contract overlap. `segment_conflict` is deliberately **not** added to it; it uses person-scoped halts and holds (§15.4). Day-sum fallback applies to legacy rows only |
| SS spec (phase 5 §2.9, BR-9b, INV-7 G4) | Day count = `ssDayCount` (segments for attendance-based, day state for exempt) |
| Billing spec (phase 7) | Fixed-pay exempt contracts are excluded from attendance labour lines; exempt billing follows commercial contract terms: `lump_sum`, person-level monthly `fixed_staff`, or hourly `roster_required` (R13) |
| FR-ATT-11 source flags | Per-segment origin is the truth; `source_flag` is derived (§10) |
| FR-EMP-11 / PRD §1087, §1279 / E-2, E-3 screen specs | Exempt = fixed monthly pay only; the flag/pay conflict is a validation refusal plus a data-quality item; exempt billing per R13 (monthly amount, or المطلوب × hourly rate, `roster_required_hours` basis) |
| PD-585 | Write admissibility reads segments; overlap is a DB exclusion |
| PD-586 | Acceptance is equality with the server's **fresh** suggestion at submit time; any difference is `supervisor_typed` with a mandatory reason (R5) |
| PD-587, PD-622 | Repair = `device_repaired` |
| PD-631 | Segment-based input hash |
| PD-658 | Fingerprint v2 |

**Phase-3 spec:** §2.10 (`:372`), §2.11 (`:376`), §2.12 (`:384`), `:60`, `:92`, `:97`, `:101`, `:368`, `:452`, `:454-457`, `:480-481`.

**Phase-4 spec:** `:84`, `:136`, `:271-281`; gate `:47`.

**Phase-7:** the checkout-threshold note.

**PRD:**
- persona `:107`;
- §3.2.4 (`:455-471`);
- PRD-INV-7 (`:954`), redefined as "absence = no record + day state";
- §5.3 (`:1426-1433`);
- §5.4.5 (`:1626-1633`);
- FR-EMP-11 text (`:1279`): "it feeds billing" becomes "billing follows the commercial contract's terms; attendance is optional evidence" (OD-1);
- §4.10 / migration: hour-total history goes to opening history (OD-5);
- T-2/T-8/T-10 rows (`:2174-2182`);
- §6.4.1 (`:2204`).

**requirements.md:** glossary «المقترح» (`:82`), FR-EMP-11 (`:119`), §4.3 (`:146`), §7-2 (`:359`).

**Other docs:**
- `docs/screens.md:122`;
- the ops guide `phase-04/05-weekly-and-monthly-grid.html:104`;
- `docs/handoffs/manual-attendance-design.md` MA-1.5, MA-5;
- M4/M5 QA rules (`RULES.md:108, :111-112, :125, :203`; M5-R-F4).

**Unchanged:** FR-ATT-2/3/4/12/14, PD-105, PD-135, PD-136, PD-202, PD-272, gate `:20`, `:141`.

## 14. Target API contracts

| Contract | Target |
|---|---|
| **Segment input** (shared) | `{ in_at: 'HH:mm', out_at: 'HH:mm', ends_next_day?: boolean }`. `out_at < in_at` means next day; `out_at = in_at` requires `ends_next_day: true` and means 24 h. The server composes Amman instants (`composeFromTo`, PD-272) |
| `POST /attendance/manual` | `{ contract_id, entry_date, segments: SegmentInput[1..n], accepted_suggestion: boolean, reason_code_id, note }`. The `seconds` arm is **removed** online; the outbox keeps a legacy parse arm that routes to a `sync_conflict` [R]. Accepted suggestion: segments must equal the server's fresh suggestion, giving origin `roster_suggestion_accepted`; otherwise `supervisor_typed` with a reason |
| `PUT /attendance/{id}/segments` (new; replaces the from-to arm of `PUT /attendance/{id}`) | `{ segments: SegmentInput[], reason_code_id, note, expected_version }`. Replaces the typed/accepted segment set; refused if it touches device segments (→ T-6) or lengthens past evidence (R8) |
| `POST /attendance/{id}/adjustments` (replaces the `to_seconds` arm) | `{ kind: 'discretion' \| 'approved_reduction', to_seconds, reason_code_id, note, override_id, expected_version }`. BR-16 ceiling on discretion for every origin |
| `POST /attendance/suggest` | Returns `{ contract_id, entry_date, segments: [{in_at, out_at, crosses_midnight}] \| null, reason_if_null }` instead of `suggested_seconds` |
| Grid read (`GridCell`) | Adds `segments: [{in_at, out_at, origin, crosses_midnight}]` (effective), `segment_count`, `has_open_evidence` (a lone punch is pending), `contract_exempt`. `hours` stays the derived payable. `times_unknown` stays for legacy |
| Person month / day detail | Segments per contribution, plus the superseded evidence on demand |
| `POST /punches/pair` (T-6) | Typed side sent as `HH:mm` (+ `ends_next_day`), composed by the server; today the browser builds the ISO (`T06:61-70`) |
| `POST /punches/pairs/{id}/replace` (T-6, new) [rev 5] | `{ segments: SegmentInput[], reason_code_id, note, expected_version }`. The one act that supersedes a **wrong automatic pair** (PD-622's case, which T-1's from-to may no longer do under R7): the device pair is superseded, never deleted, its events stay evidence; the replacement is `device_repaired` when it keeps at least one real punch, else `supervisor_typed` with a mandatory reason. Refused in a closed or proposed month (PD-565); audited; restarts approval via fingerprint v2 |
| Paste | Cells: blank = same; `HH:mm-HH:mm[;HH:mm-HH:mm]` = segments; a bare number on a blank day is refused ("أدخل الدخول والخروج"); a bare number on an existing record is a `discretion` only if the user picks it explicitly |
| Timesheet import | Fields `employee_number, date, in, out` (+ optional `out_date` or `ends_next_day`, `reason`). `hours` removed. Duplicate key `(employee, date, in)` replaces `(employee, date)` |
| Sync | `manual_entry` payload = the segment shape; the slice carries suggested segments; `roster_version_hash` over segments (PD-306) |
| Approval / portal payloads (`workflow/action.ts`) | Add per-worker segments (or first-in/last-out plus count) for the sheet; fingerprint v2 |
| Removed fields (write side) | `seconds`, `to_seconds` with `kind=correction`, `suggested_seconds`, timesheet `hours`. Read fields `times_unknown`, `manual_in_at/out_at` kept until WS-G |

## 15. Preventing double counting, and late device evidence after roster approval (L-1)

1. **One interval law.** Effective segments of a person never overlap: a DB exclusion constraint (§10), plus the same check in write admissibility for a friendly 409. Summation is then a plain Σ over effective segments.
2. **Arrival matrix:**

| Existing effective segment | Arriving | Result |
|---|---|---|
| none | device | Effective `device` segment |
| `roster_suggestion_accepted` / `supervisor_typed` / `device_repaired` | device, **overlapping** | Device segment stored **held**. A `segment_conflict` item opens (critical), carrying both segments, the hour difference and the approval state. **Record unchanged; the person's slip is halted (pays 0 in that run) until resolution**; no sum |
| same | device, **not overlapping** | Effective; the day becomes mixed-origin. Rare and legitimate: e.g. a typed morning when the device failed, plus a device afternoon. Needs no review, but is shown on T-4/T-9 |
| `device` | typed / accepted, overlapping | Refused (409): «يوجد حضور من الجهاز لهذا الوقت — استخدم T-6» |
| `device` | the same punch events re-imported | Idempotent (event identity), no new segment |
| `device` | a new device pair overlapping (a second device, or FILO + BioTime) | Duplicate readers are de-duplicated by cleaning first (`cleaning_action.rule = 'same_state_duplicate'`, `0750:47-49`), and raise nothing. Only a genuine residual overlap after cleaning holds the later segment with a `segment_conflict` (rare) |

3. **Resolution of `segment_conflict`** (T-6, reachable from T-7, T-1, T-4). Each choice is one audited act (actor, time, reason, before/after segments, hour delta):
   - **Adopt device:** the device segment becomes effective and the approved segment is superseded, never deleted. Payable is recomputed, classification is refreshed, the fingerprint changes, and the sheet approval restarts (PD-658).
   - **Keep approved:** a reason is mandatory. The device segment stays held as evidence and remains visible.
   - **Edit:** a new typed segment supersedes both. R8 applies: no lengthening past the device evidence; anything more is a discretion adjustment.

   **Why the device is "stronger evidence" without auto-replacing:** the conflict screen pre-selects «اعتماد بصمة الجهاز» and shows the device times first, but nothing changes until a user confirms.
4. **Visibility before money moves, scoped to the person:**
   - **Do not reuse the PD-661 gate.** It refuses the **whole payroll run** (`payroll/run/service.ts:692-718`) and the whole billing run (`billing/run/service.ts:2124-2142`), and it has **no override** (`DECISIONS.md:940`) [rev-3 review]. One conflict would stop a department.
   - **Payroll:** the **record is unchanged**; halt only the affected person's slip via the existing `persistHaltedSlip` path, with reason `segment_conflict` — that slip **pays 0 in that run until resolution** while the rest of the run proceeds.
   - **Billing:** hold only the affected record's lines with a new hold reason `segment_conflict` (precedent: `midnight_choice_pending`, `run/service.ts:1366`).
   - **Close:** blocked for the department-month until resolved, with no override, consistent with PD-661.
   - An open conflict is in fingerprint v2, so an approved sheet re-opens.
   - T-1/T-2/T-4 mark the day «تعارض بين الحضور المعتمد وبصمة الجهاز».
   - **Closed or proposed month:** a late device punch is refused by attribution today (PD-565). The pair stays as unattributed evidence. Closed pay never changes; the late evidence surfaces as a post-close difference (the existing فروقات / E2E-013…016 controls), not as a `segment_conflict`.
   - **Device vs device** (two readers): duplicates are removed by cleaning de-duplication (`cleaning_action.rule = 'same_state_duplicate'`, `0750:47-49` — not PD-133, which is badge scope) and raise nothing. Only a residual genuine overlap after cleaning becomes a `segment_conflict` (matrix above).
5. **`record-upsert.ts`** stops summing blindly: `segment_seconds` = Σ effective (non-held, non-superseded) segments. The existing defect (§3) disappears.

**Implementation constraints from the rev-3 review:**
- **The exclusion constraint is `DEFERRABLE INITIALLY DEFERRED`.** The from-to correction inserts the replacement pair before superseding the old ones, because the supersede link points to the new row (`offline-capture.ts:629-658`). §15 "Edit" works the same way.
- **The constraint applies only to attributed segments** (`employment_contract_id IS NOT NULL`). Unattributed evidence pairs (fresh has 627), closed-month leftovers (`attribution.service.ts:262-275`), rerun / badge-reprocess updates (`import.service.ts:2695, :2837`) and identity merge (`movers.ts:333`) never trip it.
- **The held-or-effective decision is made in `upsertAttributedRecord`** before the contract is set on the pair (`record-upsert.ts:78`), under a per-person advisory lock. Pairing, rerun, reprocess and merge all reach this one point.
- **The roster-window rescue can create overlapping device pairs on its own** (reproduced: `[06:00,18:07)` + `[18:04,06:00)`). Pairing must trim or merge such pairs before attribution, or the second one is held.
- **One effective-segment view** (non-superseded, non-held, attributed) replaces about 15 readers that filter only superseded pairs. Among them are money paths: grace first-IN (`payable.service.ts:111-116`), classification intervals (`runner.ts:1838-1849`), and `daily-sheet.service.ts:489-496`, which has no filter at all.
- **The unique index `punch_pair_one_manual_per_person_start`** gains `WHERE superseded_by_pair_id IS NULL`. Otherwise editing only the OUT of a typed segment fails with 23505 (`0300:370-372`).
- **Mixed-origin days:** T-6 (`punches.service.ts:548`) and manual create (`manual-write-rules.ts:213`) currently refuse a day that has the other origin. Relax both to the non-overlap rule.
6. **Cross-contract:** the exclusion is per person, so it subsumes write-time cross-contract overlap. PD-661's live gate stays for legacy rows and as defence in depth.

## 16. Split shifts and 24-hour shifts

- **Split:** n effective segments on one `(person, contract, entry_date)`. `entry_date` = date of the **first** IN of the shift (FR-ATT-4).
  - **Today each pair takes its own IN date** (state machine; T-6 `punches.service.ts:495-497`). So `22:00–02:00 + 03:00–06:00` gives two records, and rev 2's "BR-5 unchanged" was wrong [rev-3 review].
  - **New, explicit shift-grouping rule (WS-C):**
    - A segment belongs to roster day D when its IN falls inside D's shift window, extended by `grace_policy.shift_grouping_tolerance` (a new key, default 2 h).
    - Otherwise, when there is no roster or the IN lies outside every window, it belongs to the previous segment's day if its IN is within `grace_policy.split_break_max` (a new key, default 4 h) of that segment's OUT.
    - Otherwise it belongs to its own IN date.
    - The rule is deterministic, applied in one function used by pairing, T-6 and manual capture.
  - Manual segment input gains an optional `starts_next_day` (for the second segment of a night shift), alongside `ends_next_day`.
  - Lateness = first IN versus shift start; early leave = last OUT versus shift end.
  - Breaks are the gaps and are not paid.
- **Overnight:** `out_at < in_at` clock means next day (exists today).
- **24 h:** `in = out` clock plus `ends_next_day = true` → 86,400 s. Allowed by `punch_pair` today; only the input layer refuses it (Gap A).
  - `over_20h_span` must not fire when the day has an approved R-12 coverage exception or a 24 h shift type.
  - The day-total limit stays at ≤ 24 h per person-day across contracts (PD-585).
  - T-6's `max_span_hours` (20 h, `punches.service.ts:504-506`) applies to typed completions, except when the roster window for the day is 24 h. Then the cap is 24 h.
  - `over_16h_person_day` (`alerts.service.ts:185`) fires on every 24 h day. It is suppressed (evidence-only) when the roster window or an approved coverage exception explains the span.
  - BR-5a: a 24 h segment starting 06:00 crosses one midnight; one starting 18:00 crosses one midnight and ends at 18:00. Never more than one midnight, because segments are ≤ 24 h. The split already handles one crossing per segment.
- **Display:** T-1/T-2/T-3 show `08:00–12:00 · 14:00–18:00` (+ a moon icon when crossing midnight); the hours figure is derived.

## 17. Incomplete punches

- **Attendance-based:**
  - A lone IN becomes `unpaired_punch`; a lone OUT becomes `orphan_out`. **There is no `stray_in` kind** (R6). The day is `pending`; there is no segment and no pay.
  - Completion via T-6 types the missing instant, prefilled from the **live suggested segment** for that contract-day (not the frozen `suggested_out`) [R]. The result is a `device_repaired` segment keeping the real punch.
  - At close, an unresolved day follows `absence_policy.incomplete_day` and the existing queue rules.
- **Fingerprint-exempt:** no queue item is raised when every live contract of the person on the punch date is fixed-pay exempt (§12.1). Punches and any pairs they form are kept as evidence and shown on T-4/T-6. They never decide pay (R9).
- **Cross-file night shifts:** carry an unpaired IN from batch N into the pairing of batch N+1 for the same badge, within the pairing window.
  - The design must reconcile this with per-batch claimed-punch tracking (`pairing.service.ts:55-66`), so a carried IN is claimed exactly once and its `unpaired_punch` item is resolved by the later pair.
  - Add a gate witness first, because this is inferred rather than observed.
- **No open segments:** `out_at NOT NULL` on segments (§10).
- **Manual incomplete:** never captured (OD-3). The segment input requires both clocks. A supervisor enters the day only when both are known. Only real device evidence can be incomplete.

## 18. Retiring new `times_unknown` writes, keeping legacy reads

1. **Writers:** remove the `seconds` arm (P1–P5). `offline-capture.ts:322` can no longer compute `true`.
2. **DB:** a BEFORE INSERT/UPDATE trigger rejects `times_unknown = true` on insert and any `false → true` transition. Legacy rows still update freely (payable recompute, device upsert, department move) [R].
3. **Reads:** keep every consumer's legacy branch (day-sum fallback, «بلا أوقات», the T-9 legacy print). T-1 un-hides segment editing on a legacy cell [R]; saving segments converts it (the server already clears the flag, `offline-capture.ts:661-673`).
4. **Fingerprint:** v2 hashes segments; v1 stays computable for stored approvals.
5. **Removal (WS-G):** once the reseed leaves zero legacy rows in dev, drop `times_unknown`, `manual_in_at/out_at`, `suggested_seconds` and the day-sum branches. OD-5 means no history will be imported as attendance.

## 19. Seed and test fixtures

| Item | Plan |
|---|---|
| `seed/p5/walk.ts:345-358` (12,287 `آلي` no-pair rows) | Generate device segments (two `punch_event`s + `state_machine` pair) from the roster windows |
| `seed/p3/month.ts:830-837` `pushSuggested` | Generate `roster_suggestion_accepted` segments with `accepted_by` = the seed supervisor |
| `seed/p3/historical.ts` (Cementra/JPMC totals witnesses) | Remove. The day-sum legacy path keeps a dedicated **unit** witness that builds a legacy row inside its own transaction (with the trigger relaxed via a test-only GUC, or inserted before the trigger in a migration-test) |
| Zero-hour seed rows (if any) | Replace with day states (no record) |
| `fixtures/p3/attendance-records.ts:646` and other untimed fixtures (`p7/engine-world.ts:370`, `inv-07.spec.ts:386`, `d1`/`d3`, `profitability.perf.ts`) | Give each fixture a segment builder (`withSegments([...])`) that inserts events, pair and record together. Fixtures that test legacy behaviour use the explicit legacy builder |
| api specs with `seconds` bodies (29) / `times_unknown` (24) | Re-triage per file: create → segments; correction → segments; discretion → adjustments endpoint; legacy assertions → legacy witness |
| app specs (`t01`, `t01-logic`, `t02-logic`, `t08`, `t16`, `pwa/degrade-not-refuse`, `t05`, `timesheet-import-messages`, `a18`) | Rewritten in the WS that changes each screen |
| `@tajwal/e2e` actions (`t2.ts:90-96`; `t1.ts` already from-to) | Update and merge to main (QA orchestration rule); add `acceptSuggestedSegment`, `typeSplitShift`, `completeMissingOut` |
| Template DB / dev | Rebuild the test template from main after WS-B (never from a lane). Dev reseed **only after asking** |

## 20. Surface-by-surface impact

| Surface | Target behaviour |
|---|---|
| **T-1** | Cell = derived hours + origin underline (FR-ATT-11) + a split marker. F2 = segment editor (1..n rows, `ends_next_day`), prefilled from effective typed/accepted segments or the suggestion. On device segments it is read-only with a link to T-6. Ctrl+D accepts suggested segments. Exempt rows are marked «معفى» with no blanks to fill. The hours mode is removed |
| **T-2** (touch) | Per row: suggested segment shown as IN/OUT; Enter accepts; edit opens a segment sheet (two ≥44 px time inputs per segment, add-segment). Exempt rows are excluded or greyed. Mixed or device days are read-only. **Main UX risk: design and prototype first** |
| **T-3** | Same as T-2, weekly |
| **T-4** | Segments per day in the drawer, superseded evidence on demand, `exempt` day state, `pending` reason (incomplete / segment conflict) |
| **T-5** | Timesheet: mapping requires `in` and `out` (optional `out_date`/`ends_next_day`); a file with only an `hours` column is rejected at mapping with a clear message; preview verdicts add `missing_times`, `segment_overlap`, `device_attendance_exists` (kept). Split shifts are multiple rows; duplicate key `(employee, date, in)`; re-import idempotency compares segments. Punch imports (BioTime/FILO/CSV) unchanged |
| **T-15** | No change (evidence templates) |
| **T-6** | Unchanged repair semantics; server-side instant composition; live suggested prefill; **conflict resolution panel** (adopt device, pre-selected / keep approved with reason / edit), showing both segments, the hour delta and the approval state; **replace a wrong automatic pair** (§14 `…/replace`, rev 5 — T-1's from-to no longer supersedes device pairs, PD-622 as amended); exempt punches viewable with no queue |
| **T-7** | New critical `segment_conflict` kind (links to T-6); the «corrected» link targets the segment editor or T-6, not hours-only T-8; no items for exempt contracts |
| **T-8** | Becomes **adjustments**: discretion ↑ (ceiling, note) and approved reduction ↓ (reason, approver). Shows the segments read-only for context. Hours-only "correction" removed |
| **T-9** | Prints each segment's IN/OUT and origin («مقترح من الروستر — اعتمده المشرف», «يدوي», «مصلح»), derived hours, adjustments separately. «بلا أوقات» only for legacy rows |
| **T-10** (offline) | Same as T-2 offline: suggested segments in the slice; outbox sends segments; legacy queued `seconds` commands are parked as `sync_conflict` on replay |
| **T-16** | Returned-sheet edits use the segment editor (or adjustments); no `payable_seconds/3600` float |
| **Imports** | Device imports produce segments as today, plus the §15 rules on arrival; cross-file night carry-over; exempt contracts raise no queue |
| **Paste** | Segment cells only for creates; numeric cells refused on blank days; on existing records numeric means an explicit discretion |
| **Offline** | Segment payload; PD-182 revalidation on segments; legacy parse arm |
| **Roster suggestions** | Suggested segments derived from the walk (coverage exception → transition → boundary half → shift window); null with a reason where inexpressible |
| **Classification** | Inputs = effective segments (multi-interval). BR-5a splits each segment at midnight; grace and lateness use first IN; person-day overlap uses segments; input hash changes once at cut-over (open periods re-classified, closed/proposed frozen, PD-631) |
| **Payroll** | No formula change. Population comes from contracts (unchanged). Exempt pay = fixed salary (unchanged; witness that no classification row is needed). SS = `ssDayCount` (§12.3). An open `segment_conflict` leaves the record unchanged and halts only that person's slip — pays 0 in that run until resolution (§15.4). Fixed-pay exempt corrections (proration, leave, general allowance) per §12.2 |
| **Billing** | No pricing change for attendance-based staff. Exempt: `lump_sum`, `fixed_staff` or `roster_required` (R13), never attendance. The run snapshot reads segments instead of `manual_*`. Exempt contracts are excluded from attendance labour lines; exempt billing follows commercial contract terms (§12.4). `checkoutBandCrossCheck` stays unwired (follow-up) |
| **Signed sheets** | As T-9. The client signs clocks and origin; the fingerprint v2 covers segments and origin |
| **E-2 / E-3 / A-9** | Exempt flag and contract pay-kind validation; rule-save warning; conflict badge «تعارض إعداد: معفى بأجر غير شهري» (§12.0b) |
| **Portals** | Client approval page (C-1/C-2): per-worker segments (or first-in/last-out + count) with origin beside hours. S-1 employee portal: own segments and derived hours; exempt shows the day state, not hours |

## 21. Implementation plan: workstreams in risk order

The guiding principle: **foundations first, enforcement last.** Each workstream lands green on main before the next one starts writing.

| WS | Scope | Depends | Risk |
|---|---|---|---|
| **WS-0 Decision** | Land PD-673 (re-grep the number) plus the amendments in §13; amend specs/PRD/requirements/QA rules in one doc pass. All owner questions are closed | — | low |
| **WS-A Read model, witnesses, spikes** | Write failing gate witnesses first: double count (device after typed and after accepted suggestion → held + conflict, record unchanged and that person's slip halted), 24 h coverage capture, split shift, cross-file night shift, exempt lone punch raises nothing, exempt payroll with no classification, SS exempt first-month and `distinct_days_only`, exempt not billed from stray segments. Add segments to `GridCell` / person-month / day detail / approval payloads (read only). Add the suggested-segment derivation on the walk (PD-118) and expose it on `suggest` and the slice alongside `suggested_seconds`. **Spikes:** (1) inventory of how commercial contracts / price lists bill exempt titles (decides whether `fixed_staff` is built); (2) the payslip-halt (`persistHaltedSlip`) and billing-hold paths that `segment_conflict` will use (§15.4); (3) the exact null-suggestion classes of `rostering_shift_windows()` — double-shift transition days, boundary halves, work days with no shift type, and windows that disagree across the person's contracts — which fixes the R5 null list; (4) the zero-hour-record **consumer inventory** (R10): every reader of typed zero-hour rows, proving there is no consumer beyond the SS day count (§12.3) and the unworked-public-holiday allowance (§12.4b) before WS-F cut-over | WS-0 | low (additive) |
| **WS-B Segment schema** | Migration: segment `origin`, `accepted_by/at`, `suggested_in/out_at`, `held_by_item_id`; `out_at NOT NULL`; overlap exclusion constraint, **DEFERRABLE INITIALLY DEFERRED, attributed segments only** (check dev/test data for violations first: 0 found on 2 Oct); manual-start unique index scoped to non-superseded rows; adjustment kinds `approved_reduction`; `segment_conflict` kind; `times_unknown` insert/transition trigger; attendance-record ≥1-segment deferred trigger (post-cut-over rows). **Re-comment two applied migration files — comments only, never edit an applied migration:** `0103_identity.sql:86-88` (whose «Attendance is still captured for these people» is superseded, R9) and `0300_attendance_ingestion.sql:303-304` (the `punch_pair.entry_date` comment, amended by R1). Rebuild the test template from main | WS-A | **high** (schema + fixtures). Do it in a worktree with a cloned lane DB; `DATABASE_URL` set explicitly |
| **WS-C Write rules** | T-6 replace-pair service (§14, rev 5; PD-622 as amended); held-or-effective decision in `upsertAttributedRecord` under a per-person advisory lock; the effective-segment view adopted by every reader (§15 constraints); roster-rescue overlap trimming; shift-grouping rule for split and night segments (§16); person-scoped payslip halt and billing hold for `segment_conflict`; late device in closed months stays unattributed evidence and becomes a post-close difference; `record-upsert.ts` effective-segment Σ plus the §15 arrival matrix (held + `segment_conflict`, never auto-supersede); the conflict resolution service (adopt / keep / edit, audited); `segment_conflict` as a person-scoped payslip halt, billing-line hold and close block (§15.4), and in fingerprint v2; write admissibility on segments; R8 (no lengthening past evidence; device supersession only via T-6); BR-16 on every origin; `over_20h_span` exemption for approved 24 h windows; grace via the override-aware window; exempt: pairing raises no queue, the roster-mismatch detector excludes exempt; cross-file night carry-over | WS-B | **high** (money paths) |
| **WS-D API contracts** | Segment input (incl. `ends_next_day`); `POST /attendance/manual` segments; `PUT …/segments`; `POST …/adjustments`; T-6 server composition; paste segment cells; timesheet `in/out` with split rows; sync segment payload and legacy parse arm; fingerprint v2. Old arms still accepted, but marked deprecated | WS-C | medium |
| **WS-E Screens** | Operator docs when each screen ships (rev 5: the ops guide `phase-04/05-weekly-and-monthly-grid.html` F2 section and `phase-04/NOTES.md:199` describe today's running product, so they were NOT amended in WS-0); `contract_exempt` on the grid read; exempt rows on T-1/T-2/T-3/T-10 shown «معفى من البصمة» with nothing to fill; T-9 prints exempt rows as «معفى من البصمة», never blank (today `daily-sheet.service.ts:433` lists every contract); E-2/E-3/A-9 validation UI; T-1 segment editor, Ctrl+D; T-2/T-3/T-10 touch segment rows (design spike first); T-8 adjustments; T-6 prefill and conflict resolution; T-7 kind; T-9 print; T-16; T-4 drawer; T-5 timesheet mapping/preview; portals | WS-D | medium (UX on touch) |
| **WS-F Enforcement and data** | Remove the `seconds` / `to_seconds kind=correction` arms (keep the outbox legacy arm); regenerate seeds; fix fixtures; reseed dev (ask first); re-classify open periods; `ssDayCount` replaces the record count (§12.3); billing: exempt exclusion in `loadAttendance`, per commercial contract together with its replacement (`lump_sum` / person-level monthly `fixed_staff` / hourly `roster_required`, R13); rate resolver `uom = hour` filter; profitability exclusion (§12.4); duplicates detector rebased on segment overlap (§12.2); `roster_required` leave subtraction and holiday/rest calculators (R13); the migration adding **`billing_line.quantity_basis`** for `roster_required_hours` (R13). **Public-holiday allowance off zero records** (§12.4b), landed before any zero record disappears | WS-E, WS-X | **high** (cut-over) |
| **WS-X Exempt correctness** (parallel to WS-B…WS-E) | SS policy parameter for the states counted as SS days (§12.3); `statement_ids` rebased on segments; validation and data-quality report for flag/pay conflicts (§12.0b): E-2, E-3 and A-9/A-10 refusals or warnings, template seeding of the fixed policy for the exempt cohort; one dated, per-contract predicate `isFixedPayExempt` (§12.0) used by payroll, day-facts (evaluated before `not_rostered`), pairing queue, mismatch detector, SS, billing and screens; fixed-pay proration, leave and general-allowance fixes (§12.2); `ssDayCount` exempt half (§12.3 b); leave paid-flag exposure; seed regeneration of the exempt cohort (monthly + fixed) plus one conflict fixture | WS-0 | medium (payroll money) |
| **WS-G Legacy removal (optional, later)** | Drop `times_unknown`, `manual_in_at/out_at`, `suggested_seconds`, day-sum branches, fingerprint v1; optional physical rename `punch_pair` → `attendance_segment` | WS-F | medium |

**Exempt SS can land earlier than WS-F.** `ssDayCount` for fixed-pay exempt (§12.3 b) depends only on day-facts and the dated predicate (§12.0). It fixes today's first-month SS gap now. **The billing exclusion must not land early**: it lands per commercial contract with its replacement, in WS-F (§12.4).

Worker model per lane (repo rule, `.claude/skills/tajwal-qa-orchestration`): `gpt-6-luna/max` for WS-B, WS-C and the T-2/T-10 design (new flows, money paths); `gpt-6-luna/high` for WS-A read additions, WS-D plumbing, fixture conversion and QA execution with existing actions.

## 22. Tests and QA per stage

| Stage | Required evidence |
|---|---|
| WS-0 | The PD refuted by an adversarial pass before landing (memory rule); doc diff reviewed |
| WS-A | Red witnesses committed first: double count, 24 h, split, cross-file night, exempt queue, SS exempt days. Contract snapshot tests for the new read fields; `pnpm -C app typecheck`; targeted api specs on a template-cloned lane DB |
| WS-B | Migration up on a clone of the template; exclusion-constraint violation scan on dev and test data (expect 0); trigger tests (legacy update allowed, new `true` refused, false→true refused); the attendance ≥1-segment trigger; all p3 gate specs that build fixtures, run targeted with the fixture builders converted in the same step |
| WS-C | Money-path specs: payable Σ with split shifts; the §15 arrival matrix (suggested/typed/repaired/device × overlap/non-overlap × before/after approval). Assert: held, never summed, pay unchanged, the person's slip is halted while the rest of the run proceeds, the record's billing lines are held, close is blocked, and the fingerprint re-opens. Resolution acts (adopt → supersede + recompute + audit + approval restart; keep → reason required, device stays held; edit → R8). R8 refusals; BR-16 on a typed segment; grace on an override day; BR-5a per segment; PD-661 gate unchanged for cross-contract overlap; mutation kills on the arrival matrix, the resolution and the exclusion (serialize kills on one DB); exempt: no queue, no mismatch item |
| WS-D | Contract specs per endpoint (segment shapes, 24 h flag, refusal of bare totals, legacy outbox arm → `sync_conflict` without failing the batch); paste and timesheet parsing tables (overnight, 24 h, split, duplicates, `missing_times`) |
| WS-E | Exempt rows on T-1/T-2/T-3/T-10 (nothing to fill, Ctrl+D skips) and T-9 («معفى من البصمة», not blank). App specs per screen (getByTestId, new testids added as needed); touch target sizes on T-2/T-10; `@tajwal/e2e` actions updated and merged; a Playwright lifecycle slice: accept the suggestion on T-2 → device file arrives → `segment_conflict` on T-7, pay unchanged, that person's slip halted (rest of the run proceeds) → resolve «اعتماد بصمة الجهاز» on T-6 → payable recomputed, approval restarted, T-9 prints device clocks, and the audit shows both; split shift on T-1; 24 h coverage day on T-2; lone IN repaired on T-6; exempt worker with no punches → no queue, day `exempt` |
| WS-F | Reseed dev (after asking) and census: 0 untimed post-cut-over records, 0 `times_unknown=true` new rows, 0 overlapping effective segments; re-classification of open periods compared before/after (expected diffs only on BR-5a/overlap days). SS before/after report: no active entitled person loses covered days, and exempt first-month hires gain coverage. Billing run diff: exempt staff absent from hourly lines, present per contract terms; full-lifecycle QA run (Phosphate cohort) as the gate walk; ask before skipping the full suite at the phase gate |
| WS-G | Legacy-branch removal behind a green suite; fingerprint v1 retirement after no stored approvals reference it |
| WS-X | SS: exempt rest days and public holidays counted; `not_employed` excluded; unpaid leave excluded; `statement_ids` populated for device days. Validation specs: E-2 refuses exempt on a non-monthly contract; E-3 refuses a non-monthly contract for an exempt person unless the flag is cleared; the A-9 warning plus reason; the data-quality report lists each conflict reason; a conflict contract behaves attendance-based end to end (queue raised, pay per policy, billed from attendance). Payroll specs for a fixed-pay exempt person: mid-month hire/leave proration, paid leave not doubled, unpaid leave deducts, general allowance from entitled days, stray device segments never priced. Predicate specs: flag + policy, dated rule change mid-month. Day-facts: exempt evaluated before `not_rostered`. SS: exempt first-month coverage, `distinct_days_only`, before/after report |
| WS-C additions | Exclusion constraint deferred-commit tests (from-to correction over a device day; §15 Edit). Rerun, badge reprocess and merge never abort. Roster-rescue overlap trimmed. Split night shift `22:00–02:00 + 03:00–06:00` lands on one entry date. Effective-segment view: a held segment counted by no reader (grace, classification, daily sheet, fingerprint, billing snapshot, SS). Person-scoped halt and hold for `segment_conflict` (the rest of the run proceeds). Late device in a closed month: evidence kept, closed pay unchanged, a post-close difference raised |
| WS-F additions | Holiday allowance billed on a public holiday with no attendance record (classification/billing witness). Billing: no double line from a monthly item; resolver ignores monthly cells for hourly lines; exempt exclusion per commercial contract with its replacement, open-period rerun diff reviewed. `roster_required` lines: quantity = المطلوب over employed non-leave days; a public holiday appears only as `holiday_unworked`; no OT; provenance and the projection snapshot stored; a re-run with a changed roster gives a correction line; no attendance row read or written for the exempt contract. Exempt hourly invoice includes `holiday_unworked` on a recognised holiday and `rest_pay` when `bills_rest_pay`. A leave day is subtracted from the quantity. Profitability excludes fixed-pay exempt hours. Duplicates detector: a legitimate cross-contract split shift raises nothing |

Classify every failing step as **harness** or **product** (QA rule), and keep evidence proportional: screenshots only for UI acceptance steps, not for every API assertion.

## 23. Risks, rollback points and out-of-scope items

### 23.1 Risks

| Risk | Where | Mitigation |
|---|---|---|
| Touch ergonomics: two time inputs per segment on T-2/T-10 slow the exception-only workflow | WS-E | Design spike first. Suggested segments prefilled, so Enter accepts; edits open a sheet |
| Exclusion constraint rejects existing data or a race between importer and supervisor | WS-B/WS-C | Violation scan before adding it. Writers decide held-or-effective in the same transaction under the record row lock; an import never relies on catching 23P01 |
| Late-evidence conflicts pile up: many sites with suggestions plus late device files | WS-C | Person-scoped halts and holds, not run-wide refusals (§15.4). Count conflicts in the WS-F census; the T-7 queue is sized for bulk «اعتماد بصمة الجهاز» per department |
| Approval restarts at cut-over: fingerprint v2 | WS-D/WS-F | v1 stays computable; v2 applies to sheets submitted after the cut-over only; stored approvals compare against v1 |
| Classification input-hash change re-classifies open periods | WS-F | Closed/proposed periods are frozen (PD-631); before/after diff report; expected diffs only on BR-5a and overlap days |
| SS count change alters coverage | WS-F (or earlier) | `ssDayCount` witnesses plus a before/after report per person; no entitled person may lose days |
| Exempt billing: commercial terms unknown in the corpus | WS-A spike | The spike classifies each commercial contract as monthly `lump_sum`, person-level monthly or hourly. Each contract's exclusion lands with its replacement (§12.4); `fixed_staff` is built only if a person-level monthly term exists |
| Cross-file night pairing is inferred, not observed | WS-C | Red witness first; if it does not reproduce, drop the work |
| Offline tablets holding legacy `seconds` commands at cut-over | WS-D/WS-F | Legacy parse arm → `sync_conflict`; never a batch-level 400 |
| About 56 API specs built on untimed fixtures | WS-B | Fixture builders converted in the same workstream; targeted runs on template-cloned DBs |

### 23.2 Rollback points

Each workstream is additive until WS-F. That makes WS-A through WS-E reversible by reverting their merge commits.

| After | Rollback |
|---|---|
| WS-A | Pure additions: revert the commit |
| WS-B | Down-migration drops the new columns, constraint and triggers. **Rollback window:** before WS-C writes held segments or new adjustment kinds. Afterwards, rollback needs a data step that converts held segments back to plain superseded evidence, and `approved_reduction` back to `correction` |
| WS-C | Feature flag on the arrival matrix and on the conflict gate (config). Off = today's behaviour without the double count: device sum excluding manual pairs plus a warning item. A degraded but safe fallback |
| WS-D | Old request arms stay accepted (deprecated) until WS-F, so client rollback is a revert |
| WS-E | Per-screen revert; the API still accepts both shapes |
| WS-F | **Point of no easy return**: removal of the `seconds` arm, reseed, re-classification. Take a DB snapshot (QA stage snapshot) first. Rollback = restore the snapshot plus revert WS-F. Do not run WS-F on any DB holding real client data without the owner's go-ahead |
| WS-G | Irreversible column drops. Only after a full lifecycle QA run on WS-F |

### 23.3 Out of scope (separate later work)

- **Work-suspension day state (OD-4):** a feature of its own (a new day state, its source, payroll/SS effect). Until it exists, a suspended attendance-based worker shows `absent`/`pending` per policy, and an exempt one shows `exempt`.
- **Opening history (OD-5):** migrating legacy hour-total or money history goes to a migration / payroll opening-history path (to be designed with the migration work), never to attendance.
- **Wiring `checkoutBandCrossCheck`** for AMCO checkout-threshold contracts.
- **The physical rename** `punch_pair` → `attendance_segment`.

## 24. Independent critical review (rev 3) and the decisions it surfaced

Three independent reviewers checked the decision and the plan against the code on 2 Oct 2026: payroll + SS, billing, and device/manual conflicts with overnight, 24 h and split. Their findings were verified (✓ where re-read by the orchestrator) and folded in above:
- **Payroll:** "no dependency to change" was false. Added §12.0 (one dated predicate) and §12.2 (proration, leave, general allowance, stray segments, duplicates detector).
- **SS:** pre-cut-over rows keep today's rule; entitled non-attended states counted; day-facts fixes (§12.3).
- **Billing:**
  - `fixed_staff` must use an explicit person-level marker, otherwise it double-bills a `lump_sum`;
  - the resolver needs a unit filter;
  - the exclusion goes in `loadAttendance` and lands per contract with its replacement;
  - profitability;
  - holiday allowance depends on zero-hour records (§12.4, §12.4b, blocker).
- **Money gate:** PD-661 is run-wide with no override ✓. `segment_conflict` now uses person-scoped halts and holds (§15.4).
- **Conflicts:**
  - the exclusion constraint is deferred and attributed-only;
  - the held decision is made in `upsertAttributedRecord` under an advisory lock;
  - roster-rescue overlaps are trimmed;
  - one effective-segment view;
  - the unique-index scope;
  - mixed-origin relaxations;
  - late device in closed months via PD-565 (§15).
- **Split/overnight:** an explicit shift-grouping rule replaces the false "BR-5 unchanged" (§16).
- **24 h:** the T-6 cap, the `over_16h_person_day` suppression, and BR-5a at most one midnight (§16).
- **PD-619 shells** in the ≥1-segment trigger (§10).

**Two genuine new conflicts surfaced. Both are now CLOSED by the owner (§0.2); the table is kept for the record:**

| # | Conflict | Evidence | Options | Recommendation |
|---|---|---|---|---|
| **OD-6** | **Is every fingerprint-exempt employee on fixed pay, and can a يوميات/شفتات/hourly contract be exempt?** D4 assumes exempt = fixed pay. But the system pays an exempt person fixed salary only under the `fixed_salary_no_premiums` policy; the default `standard` pays from attendance. Dev has 16 exempt persons, all under `standard` rules, including 5 يوميات, 2 شفتات and 1 مقطوع contracts. For a يوميات contract the fixed path pays one day's rate for the month | `payroll/run/compute.ts:419-421` ✓; `rules/templates/fingerprint_exempt_policy.ts:8-14`; `0103_identity.sql:48` | (a) Exempt always means fixed monthly pay: HR may not flag a non-monthly contract exempt; the policy is seeded fixed for the exempt cohort; existing conflicts are listed for HR to fix. (b) The flag alone decides "no IN/OUT", and pay stays per policy, so an attendance-paid exempt person is paid from roster hours | **(a).** FR-EMP-11 [C] defines the category as "fixed full salary", and D4 says pay is not decided by punches. A flag/policy mismatch becomes a data-quality item. Until fixed, the person is treated as attendance-based (segments required), so nobody is silently paid from nothing |
| **OD-7** | **How is a fixed-pay exempt person billed when the commercial contract prices their title per hour?** OD-1 forbids attendance as the quantity, and an hourly cell has no other quantity | `billing/run/service.ts:288-342`; price-list cells are hourly; `rate-resolver.ts:330-347` | (a) Quantity = **roster hours** (planned, documentary, FR-EMP-11 «ساعات مقترحة للتوثيق»), labelled «حسب الروستر» on the invoice. (b) The commercial contract must price exempt titles monthly (person-level item); hourly-priced exempt titles are flagged for commercial correction and not billed until then. (c) Not billable | **(a)** for hourly terms, because it bills what the contract says without inventing attendance. *(The owner ruled (a) and rejected forcing new contracts to monthly.)* |

**Status (rev 3):** superseded by rev 4.
- **OD-6** was ruled as option (a): §12.0, §12.0b, R9.
- **OD-7** was ruled as option (a), with "new contracts are not forced to monthly": §12.4 source 3, R13.

---

## 25. Final critical review (rev 4)

One independent reviewer checked the decision and the plan only, against the code, on 2 Oct 2026:
- **4 major** findings:
  - exempt hourly invoices lacked holiday and rest lines;
  - R13 lacked the leave rule, and the projection is not leave-aware;
  - four leftover PD-661-gate references;
  - pairing cannot evaluate a per-contract predicate.
- **6 minor:** leftovers, the device-vs-device wording, the §12.4b classification rows for exempt, unowned promises, the pay-kind source, and SS rest days.

All were fixed above.

**Verdict: no new business conflict.** The reviewer confirmed:
- excluding leave from the exempt billing quantity is a defensible default with parity (billing has no leave line for anyone), not a conflict with OD-7;
- approval sheets need attendance only where records exist;
- payroll population and the general allowance need no invented attendance;
- no payroll or billing path in the plan creates attendance for fixed-pay exempt staff.

**STUDY AND PLANNING ARE CLOSED.** Implementation starts in a later session with WS-0:
1. adversarial pass on PD-673;
2. re-grep the PD number;
3. land the PD and the §13 doc amendments;
4. then WS-A → WS-B → WS-C → WS-D → WS-E → WS-F, with WS-X in parallel.

---

## Appendix: rev-1 → rev-2 changes

- §0 added (owner decisions).
- Rev-1 Q-1…Q-7 closed.
- Q-3b settled as R8.
- Exempt changed from "outside capture" (rev 1) to a separate model with OD-1/OD-2 conflicts surfaced.
- Zero records → day states with the SS dependency (OD-2).
- `punch_pair` chosen as the segment table.
- Double-count rule (§15), split/24 h (§16) and incomplete handling (§17) specified.
- Workstreams and QA added.

## Appendix: rev-2 → rev-3 changes
- §0.1 added: owner rulings OD-1…OD-5 and L-1.
- **L-1 reverses rev 2's "device supersedes an accepted suggestion".** Every late overlapping device segment is now held plus a critical `segment_conflict`, pay is unchanged, and resolution is audited (§15).
- §12 rewritten as the exempt treatment: payroll (no change), SS (`ssDayCount`), billing (exclusion, plus `fixed_staff` only if a real term exists), attendance.
- R9, R10 and R7 updated; R12 added.
- §13 adds PD-661, SS spec, billing spec and FR-ATT-11 amendments.
- §23 risks and rollback added.
- §24 independent review added, with the rev-3 fixes: §12.0, §12.2, §12.3, §12.4, §12.4b, §15, §16, §10. It raised OD-6 (exempt pay policy / non-monthly exempt) and OD-7 (hourly-priced exempt billing).

## Appendix: rev-3 → rev-4 changes
- §0.2 added: owner rulings OD-6 (exempt = fixed pay; a flag/pay mismatch is a configuration conflict, treated attendance-based) and OD-7 (salary ≠ billing; hourly price × المطلوب, `roster_required_hours` basis; hourly allowed for new contracts).
- R9 rewritten (per-contract predicate with pay kind); R13 added (exempt billing quantity).
- §12.0 predicate uses `employment_contract.pay_rate_kind`; §12.0b validation and data remediation added.
- §12.4 source 3 `roster_required`, with its own holiday/rest calculators, leave subtraction (the projection is not leave-aware) and provenance.
- Pairing skips exempt queue items only when every live contract of the person is fixed-pay exempt.
- Leftover rev-2/rev-3 text corrected: no PD-661 gate reuse; device-vs-device de-duplication first; OD-7 (b) no longer recommended.
- Promised changes now owned by a WS and QA: duplicates detector, `statement_ids`, SS state parameter, profitability, `contract_exempt`, exempt rows on capture screens and T-9.

## Appendix: rev-4 → rev-5 changes

Rev 5 is the **WS-0 refute pass** and the landing of PD-673. Three read-only lanes attacked the draft rules against the code, and the orchestrator spot-checked the load-bearing claims (✓). **No owner decision (D1–D7, OD-1…OD-7, L-1) was challenged and no new owner question was raised** — every finding was a technical implementability defect or a drafting over-claim inside a rule the owner had already ruled on. §11 now carries the final text verbatim; the plan carries the corrections below.

### Verdicts per rule

| Rule | Verdict | What changed |
|---|---|---|
| **R1** Segments | NEEDS_NARROWING | Non-overlap is per **person** across all contracts, not per contract. The 24 h form is pinned to equal clocks + `ends_next_day = true`, and the equal-clock refusals in `packages/contracts/src/attendance/record.ts` and the T-1/paste/T-6 validators are named for amendment. `entry_date` is now §16's shift-grouping rule, which **amends BR-5's "date of the first entry punch"** for segments after the first, and `0300:303-304`'s comment is re-commented by WS-B |
| **R2** Evidence immutable | NEEDS_NARROWING | "Never edited" was false: three live `punch_event` UPDATEs exist (attribution resolution, `discarded_noise`). The rule now says the **instant** is immutable and that what may change is *interpretation* — attribution and cleaning state — and that de-duplication is a state, never a deletion |
| **R3** Derived hours | NEEDS_NARROWING | `device_seconds` is the live column; `segment_seconds` is a deferred WS-G rename, so the rule names the live one first. The payable layer's exclusivity is **inherited from PD-110's recompute guard** (`0301:359-366`), not a new mechanism, and the rule now carves out the adjustment layer that D3/R8 mandate |
| **R4** No totals | NEEDS_NARROWING | "No path writes hours" read as banning the adjustment endpoint. The rule now bans creating or changing attendance **times** from a total only, and names the §19 legacy unit witness as the single post-cut-over writer of `times_unknown = true` |
| **R5** Suggestions | **REFUTED** | It named the wrong function: `rostering_day` returns no clock windows (windows live in `rostering_shift_windows`, `0745:692`), and that function re-does the override-first precedence PD-118 exists to prevent. It also dropped the `day_kind = 'work'` gate that keeps suggestions off holidays, forbidden the very day classes the plan derives elsewhere (coverage-exception 24 h days, `double_shift` transitions), and omitted PD-586's freshness condition. The rule now builds on the existing window resolution, applies the same gate `rostering_suggested_seconds()` applies, and requires **equality with the server's fresh suggestion at submit time** |
| **R6** Incomplete evidence | NEEDS_NARROWING | **`stray_in` is not a queue kind** and cannot be inserted; a lone IN is `unpaired_punch`. The rule now follows the live `absence_policy.incomplete_day` (`pending` or `absent`) instead of hardcoding `pending`, and states that a closed month refuses the repair (PD-565) and surfaces the difference instead |
| **R7** No double counting | NEEDS_NARROWING | §10's constraint omitted the `employment_contract_id IS NOT NULL` predicate, so it would have rejected the 627 unattributed pairs §15.5 exempts — the constraint is now **DEFERRABLE INITIALLY DEFERRED** and attributed-only. "A typed or accepted segment overlapping a device segment is refused" contradicted live same-day supersession, so **a from-to correction no longer supersedes device segments** (PD-256/618/619 amended). "Pay stays as approved" was a money misstatement: a halted slip pays 0, so the rule now says the record is unchanged and that person's slip is halted. The exempt carve-out was added |
| **R8** Adjustments | NEEDS_NARROWING | "BR-16 on every origin" reverses two live owner PDs without naming them: it now **supersedes PD-615 and amends PD-270** by name. Added: no adjustment on a record with an open `segment_conflict`, and the ceiling is re-checked when a resolution moves the base |
| **R9** Fingerprint-exempt | **REFUTED** | The day-state claim was wrong: `statusOf` returns `public_holiday` and `rest` **before** `exempt`, so `exempt` only ever applies to a rostered work day, and §12.3(b) depends on that. The rule now states PD-545's precedence with the one change — `isFixedPayExempt` before `not_rostered` — gates the queue item per contract, and supersedes `0103:86-88`'s «Attendance is still captured for these people» |
| **R10** Day states | **REFUTED** | It presented two consumers as exhaustive while §12.4b says the WS-A inventory is still pending, claimed "zero-hour records are abolished" although §12.3(a) keeps counting zero-payable records, and moved the `payable_seconds` measure without amending PD-546. The rule now distinguishes a **reduced day** from a state, names the two known consumers, and gates the cut-over on the WS-A inventory proving there is no other |
| **R11** Timesheets | NEEDS_NARROWING | The most serious finding: "several rows per employee-day form a split shift" is **rejected today** — the duplicate key is `${personId}\0${entry_date}` and any group of ≥2 comes back `duplicate_row`. Staging has no next-day offset column either (`0751:41-43`), so a 24 h shift was unrepresentable. The rule now fixes the row shape, changes the duplicate key to `(employee, date, in)`, and rejects a row resolving to fewer than two clocks as `invalid_time` |
| **R12** History | NEEDS_NARROWING | "Migrated as payroll / opening history" promised a path no workstream owns. The rule now says the migration is **deferred** (§23.3, no workstream in this plan) and that, until it exists, such data is not imported as attendance |
| **R13** Exempt billing | NEEDS_NARROWING | Core sound, and a strong attack was disproved: rest days are zero-demand, so the quantity already excludes them and the extra lines do not double-count. Three fixes: the `0204:267` guard is `source = 'segment'`, so a rest day arriving as `coverage_exception` or `override` must be excluded explicitly; `quantity_basis` exists nowhere in the tree (WS-F migration); and "unless the commercial contract states otherwise" had no field to read, so it was removed in favour of the roster source's own holiday/rest calculators |

### Corrections applied to the plan

1. `stray_in` removed from every "keep" list (§10, §12.1, §17) and named as non-existent — §2 and §4 carried no such list, so nothing changed there.
2. §10's exclusion row gained `employment_contract_id IS NOT NULL` and **DEFERRABLE**, matching §15.
3. §12.1's "Day state: `exempt`" corrected to PD-545's precedence with `exempt` before `not_rostered`.
4. §15.2 and §15.4's device-vs-device row now cite `cleaning_action.rule = 'same_state_duplicate'` (`0750:47-49`) — **PD-133 is badge scope, not de-duplication**.
5. "Pay unchanged" replaced by "record unchanged; the person's slip is halted (pays 0 in that run) until resolution" in §15.2, §15.4 and §20, and in the WS-A witness.
6. `day-facts.ts` citations split by file: `api/src/operations/attendance/facts/day-facts.ts` for `statusOf` (`:277-295`) and `PRESENCE_HOLDING_KINDS` (`:85-90`); `packages/contracts/src/attendance/day-facts.ts` only for the status vocabulary. `roster-comparison.ts` is now given as `api/src/operations/classification/sources/roster-comparison.ts`.
7. WS-B re-comments `0103:86-88` and `0300:303-304` — **comments only, an applied migration file is never edited** — and WS-F's migration list gained `billing_line.quantity_basis`.
8. WS-A's spike list gained **(3)** the exact null-suggestion classes of `rostering_shift_windows()` and **(4)** the zero-hour-record consumer inventory that gates R10's cut-over.
9. §13's amend table gained the PD-256/618/619, PD-270, PD-545 and PD-586 effects. PD-615 was already in the supersede list and did not move.

### Two rejected lane claims

- **"The schema refuses a 24 h segment"** — **false.** `punch_pair_order` compares instants, so a 24 h segment is storable; only the input validators refuse equal clocks. That is why R1 amends the validators rather than the schema.
- **"Removing zero rows shifts PD-546's band"** — **false.** The band compares sums, and no row and a zero row sum alike, so the band does not move.

### Spot-checks that held (✓)

No `stray_in` queue kind (`cleaning/state-machine.ts:37-38`); `statusOf` orders `exempt` after PH/rest/leave (`api/src/operations/attendance/facts/day-facts.ts:277-295`); a halted slip pays 0 (`payroll/run/compute.ts:676-684`); the from-to overlap check exempts the same contract-day, so a from-to correction does supersede device pairs today (`manual-write-rules.ts:252-256`); `rostering_suggested_seconds` gates `day_kind = 'work'` (`0299:104-110`); `required_seconds` zeroes rest/PH only for `source = 'segment'` (`0204:267`).

### Landing

PD-673 is recorded in `docs/phases/DECISIONS.md` (the number re-grepped as free — PD-672 was last), and every superseded, partly superseded and amended row now carries a marker. The §13 doc amendments landed in the same pass. **No product code has been written**; implementation starts at WS-A (§21).

### Orchestrator review of the WS-0 doc diff (rev 5)
- PD-622's marker also records that a wrong automatic pair is no longer undone by T-1's from-to; §14/§20/§21 gain the T-6 replace-pair act (`POST /punches/pairs/{id}/replace`, WS-C/WS-E).
- Phase-3 spec T-2/T-3: corrected from "hours-only and stay that way" to segment rows (§20).
- PRD `punch_pair`: `out_at`/`duration_seconds` NOT NULL, event ids stay nullable (the lane had made `out_event_id` NOT NULL).
- The ops guide was **reverted**: it documents the running product; its update moves to WS-E with each screen.

## Appendix: WS-A spike decisions (rev 5.1, 2 Oct 2026)

Full report: `docs/plans/attendance-in-out-ws-a-spikes.md`. Orchestrator spot-checks ✓: the close-override waiver (`close/support.ts:185-195, :657`), and 74/74 boundary work days in tajwal_dev 2026-09 (6 h rostered) returning the whole 06:00–18:00 window from `rostering_shift_windows()`.

1. **Exempt billing (R13):** 0 exempt titles priced monthly or person-level in dev / fresh / QA r03; every cell is `uom='hour'`; 0/11 exempt contracts pass `isFixedPayExempt` today (8 fail on pay kind, 3 on policy; no `fixed_salary_no_premiums` rule exists anywhere). By §12.4's own condition **`fixed_staff` is not built**; `roster_required` is the replacement WS-F builds. The person-level marker would be the existing `price_list_item.person_id`. `lump_sum` emits nothing today (no `uom='month'` item) and needs a first-run proof before WS-F relies on it.
2. **Person-scoped money effect (R7, §15.4):** halt = `persistHaltedSlip`, hold = the `midnight_choice_pending` precedent, close = `collectBlockers`; `segment_conflict` is a new **reason** on each. **WS-B** widens all three CHECKs (`review_queue_item` kind, payslip halt reason, billing_line hold reason). **WS-C** makes `segment_conflict` immune to the override waiver in both close loops (the `unapprovedDaysBlocker` precedent). Release = rerun after resolution; no release service. Witnesses assert the queue-item close block, not only the halted slip.
3. **Suggested segments (R5):** a TypeScript derivation `suggestedSegments(contract, date)` in `operations/attendance/grid/` composing `rostering_day()` (day_kind, source, boundary_split, roster_seconds) with `rostering_shift_windows()` (window) — no new precedence. Boundary half-days use `boundaryDayWindow()` from `packages/contracts/src/rostering/cycle-expansion.ts`. **Any resolved window whose length ≠ `roster_seconds` → null `window_length_mismatch`** (never a confident wrong suggestion). PH and rest are gated on `day_kind`, not on window presence (277 PH days have a window). Null reasons: `rest_day`, `public_holiday`, `not_rostered`, `not_employed`, `work_day_no_shift_type`, `double_shift_transition_day`, `split_transition_day`, `windows_disagree`, `window_length_mismatch`, `no_window_resolved`. Coverage-exception and transition classes have no data (0 / 11 rows): WS-A builds fixtures for them.
4. **Zero-hour consumers (R10):** the R10 population is **189 pure typed zeros** in dev (172 on work days / 124 people; 6 on PH), not the 1,255 zero-payable rows — 1,066 of those are reduced days R10 keeps. Blockers before any typed zero disappears: the SS day count (WS-X/WS-F), the holiday-allowance chain (WS-F), **the approval chain** (`1124:56`, `daily-sheet.service.ts:709-721`, `workflow/action.ts:167, 192, 225` — moved into WS-A's read model), billing corrections (`detector.ts:193-194, 1218-1219`, WS-C/WS-F), department close (`kernel/org/department.service.ts:260-270`, a refusal that would become an allowance — WS-F guard) and `window-breach.ts:103-124` (WS-F). **§12.4b defaults to option (a)**: billing reads payroll's per-date holiday computation (`compute.ts:463-465`), so the `day_classification` / `billing_classification` FKs stay `NOT NULL`; owned by WS-B. Not yet read: `sync.service.ts`, `billing/invoices/service.ts`, `billing/classification/writer.ts` — WS-F's inventory finishes them.

## Appendix: WS-A witness findings (2 Oct 2026)

Witnesses: `api/test/gates/inout/` (12 `it.fails` proven red for their stated reason, 6 guards). Findings that change later workstreams:
1. **Cross-file night shift is OBSERVED, not inferred** (§17): IN in file N + OUT in file N+1 → no pair, an open `unpaired_punch` AND an open `orphan_out`, no attendance. WS-C must do the carry-over (first WS-C item).
2. **Device after an accepted suggestion is a different defect from the double count**: today the late device pair *supersedes* the accepted (totals) entry, so the accepted hours are lost; device after a typed segment *sums*. WS-C closes both.
3. **Exempt fixed-salary pay with no attendance halts the slip today** (the exempt worker is unpaid). WS-X's fixed-salary path must bypass the attendance/coverage gate, not only skip premiums.
4. **Overrides:** `cross_contract_overlap` is non-overridable only by a kind-specific route guard; a new `segment_conflict` kind inherits nothing, so WS-C adds it to the non-overridable set explicitly (and the close-loop exemption, rev 5.1 item 2).
5. **Open gap:** the "exempt stray device segment is not billed hourly" witness was dropped as vacuous (no billing line arose for reasons not isolated: classification, sheet approval, or policy). WS-F writes it with the `roster_required` work.
6. Test traps: boot `createTestApp()` after payroll fixtures (the `attendance_sheet_change` hook stamps `started_by='p5-fixture'`); `asStaff()` per test; an accepted suggestion is a totals write, so a from-to with `accepted_suggestion: true` lands `يدوي`.

## Appendix: WS-B ordering decision (2 Oct 2026, orchestrator)

WS-B must stay **additive** (§23.2: reversible until WS-F), but two of its listed items would break today's product:
- the `times_unknown` insert/transition trigger and the "≥1 effective segment" trigger refuse today's hours-only writers, which WS-F removes;
- the overlap **exclusion constraint** makes device imports fail (23P01) on exactly the double-count case (witness `double-count` a) until WS-C's held-or-effective decision exists.

Decision:
1. WS-B adds a singleton `attendance_segment_cutover (segments_required_from DATE NULL)`. Both triggers are created in WS-B but are **no-ops while it is NULL**, and apply only to records with `entry_date >= segments_required_from`. WS-F sets the date (that is the cut-over, R4/R10 "pre-cut-over rows keep today's rule").
2. The exclusion constraint moves to **WS-C's migration**, landing in the same commit as the held-or-effective decision in `upsertAttributedRecord`. WS-B runs and reports the violation scan only.
3. `origin` is NOT NULL, backfilled with the same mapping as the WS-A helper (`segments/origin.ts`); every `INSERT INTO punch_pair` writer sets it explicitly, and the readers switch from the derived helper to the column.

## Appendix: WS-B landed (2 Oct 2026) — notes for WS-C/WS-F
- Migration `1150_attendance_segments.sql`; tests `api/test/gates/inout/segment-schema-wsb.spec.ts`. Scans: 0 open pairs, 0 overlapping attributed pairs in tajwal_dev / tajwal_fresh.
- **WS-C/WS-D:** after cut-over the `punch_pair_acceptance_is_recorded` insert rule requires `accepted_by/at` on `supervisor_typed` and `roster_suggestion_accepted` segments — every typed/accepted writer must set them before WS-F sets the date. The in-place from-to UPDATE (`offline-capture.ts:623`) keeps the old origin; WS-C's segment editor sets `supervisor_typed` + `suggested_in/out_at` when an accepted suggestion is edited.
- **WS-F:** set `segments_required_from` in a migration and `REVOKE UPDATE ON attendance_segment_cutover FROM` the app role (it has UPDATE through default privileges today).
- **WS-X:** `leave_paid` comes from the applicable `leave_tier.pay_percentage > 0` (no paid flag on `leave_type`).

## Appendix: build state at pause (3 Oct 2026)

Branch `issues/inout-model` holds WS-0…WS-E, WS-X1/X2, WS-R and the finishing lanes E5/E6 — **not merged to main**. Full app suite green (152 files); api checked by area (p3/p4/p5/p6/p7/e2/inout/invariants/operations/cases green except the 4 p3 files that also fail on main: mismatch-three-way, roster-vs-actual, roster-mismatch-detector, roster-mismatch-trigger). The FULL api suite was started and stopped before finishing — run it first on resume. Lint = main's 9 pre-existing errors.

Migrations on the branch: 1150 (segments), 1151 (exclusion constraint), 1153 (punch_pair.version). tajwal_dev is NOT migrated.

Open, decided-later items:
- T-16 approval sheet lists only contract-days with a record; exempt days without one are absent (adding them changes every signed sheet's fingerprint) — product decision.
- T-3 shows no suggested segments (informational only today).
- T-3's legacy `times_unknown` path still writes `to_seconds kind=correction` — WS-F removes the legacy arms.
- A sync slice response has no Zod schema (types only).
- An offline segment capture onto a day that already has a record stays a sync_conflict (no expected_version source).

Remaining work: owner go for the merge to main (then migrate tajwal_dev) and for **WS-F** (remove seconds/to_seconds-correction arms; set segments_required_from by migration + revoke app UPDATE on attendance_segment_cutover; seed regeneration and fixture conversion; ssDayCount post-cut-over segment branch; billing exempt exclusion with `roster_required` + `billing_line.quantity_basis` + `classification_source='roster_required'` + uom='hour' filter + profitability exclusion + lump_sum first-run proof; public-holiday allowance off zero records via option (a) — flips gates/inout/holiday-allowance; department.service.ts:260-270 and window-breach.ts:103-124 guards; finish the zero-record consumer inventory (sync.service, billing invoices, billing classification writer); reseed dev only after asking). WS-G optional.

## Appendix: WS-F owner rulings (3 Oct 2026)

1. **Immediate cut-over.** `segments_required_from = '2000-01-01'` — earlier than all system data. There is no grandfathered hours-only model in development; every attendance row, past or future, is segment-backed. Dev reseed is accepted. QA snapshot DBs from before WS-F are not migrated forward. (Supersedes R10's "pre-cut-over rows keep today's counting" for every environment that exists today.)
2. **Billing: loud refusal, never a silent drop.** A day that is expected to participate in attendance-based billing but has no attendance record or no classification stops the billing run with a clear, actionable gap. Orchestrator's reading, by day-facts state for an attendance-based contract's rostered work day: `present` → billed from the record; `absent` (resolved by the absence policy) → a resolved state, bills nothing, not a gap; `pending` or `not_assessed` (unresolved, or no absence policy) → gap → refusal; record present without classification → refusal (as today). Intentional non-attendance cases are handled by their own rule, never as a missing-record exception: a fixed-pay exempt contract bills through `lump_sum` / `roster_required` (R13); public holidays and rest days bill through their calculators.
3. **Branch regressions** found by the full api run on a4c7c42e (pass on main): `gates/e2/re-012-offline-sync-guard.spec.ts` (4), `workflow/approval-routing/c-client-portal.spec.ts` (1), `workflow/approval-routing/e-edit-authority.spec.ts` (1) — fixed in WS-F. `operations/classification-coverage/review-fixes-request-drain-and-sweep.spec.ts` passed 4/4 in isolation (noise); re-run before merge.

WS-F lanes: F2 legacy write arms · F3 absent-day readers + billing gap · F4 holiday option (a) + exempt billing (R13) · F5 seeds/fixtures + `withSegments` · R2 regressions · then F1 the switch (migration) + full-suite integration. Scoping report: F0 (orchestrator scratchpad), summarised in each brief.
4. **Exempt rest_pay (owner, 3 Oct).** A fixed-pay exempt contract priced hourly, on a client with `bills_rest_pay`, bills the rest entitlement **in full, unprorated** — as if the month were fully worked — through the same rest-entitlement calculator in an unprorated mode (the worked ÷ available proration answers 0 for a contract with no attendance by design). Consistent with المطلوب: exempt billing reads the roster, never attendance.
5. **Recognized unworked public holidays (owner, 3 Oct).** An unworked public holiday is billed for every attendance-based worker whose client recognizes the holiday, including daily and hourly workers, whether or not payroll pays a holiday allowance. The payroll aggregate caps billing only where payroll computes one.

## Appendix: WS-G frozen-month evidence ruling (4 Oct 2026, orchestrator — applying R1 + PD-565)

Under PD-673 R1 and PD-565, evidence for a frozen month lands only as unattributed punches; the PD-110 zero-payable `attendance_record` capture exception is retired, not mirrored by WS-G.
