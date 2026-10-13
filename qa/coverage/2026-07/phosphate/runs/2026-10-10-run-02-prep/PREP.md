# Phosphate July 2026 — Run-02 preparation (C01–C26)

**Dates:** 10–11 Oct 2026. **Scope:** prepare the full UI rerun of C01–C26; the rerun itself was **not** started.
**Orchestrator / reviewer:** Claude (Opus 5.5). **Implementation:** Codex lanes. Per-lane model choice:

| Lane | Model | Why |
|---|---|---|
| r02-code (B items, PD rows, checklist) + delta 1 | gpt-6-luna / max | Root causes in unfamiliar code (T-7 list, queue evidence, payroll carry-over), red→green fixes |
| r02-setup (setup script, snapshot, dry P-2) + delta 1 | gpt-6-luna / max | A new end-to-end flow from p0, new loaders/actions, setup-vs-product classification |
| r02-merge (setup→prep conflict resolution) | gpt-6-luna / high | Routine conflict resolution in shared e2e actions |

Lane reports: [code-lane.md](code-lane.md), [setup.md](setup.md), [journey-log.md](journey-log.md).

## 1. Branch, commits, merge checklist

**Branch:** `issues/phos-run02-prep` (worktree `tajwal-qa-work/wt-r02-prep`), from `main` @ `bb2a4cb4`. Local commits only; not pushed, not merged to main. `issues/phos-run02-setup` was merged into it.

| Commit | Subject |
|---|---|
| `63d6dfc0` | fix: close Run-02 phosphate product gaps (B2, B5, B6 + A-6/A-7/P-4/P-7 testids and actions) |
| `9d21120b` | qa: save phosphate Run-02 prep evidence |
| `5f89bdcd` | docs: record Run-02 decisions and verification (PD-721, PD-722) |
| `35b12077` | fix: carry P-7 lines past interrupted payment runs (orchestrator review finding) |
| `750d6b2f` | docs: record Delta 1 carry-forward review |
| `6af2da29` | feat(qa): add phosphate run02 setup sequence |
| `16a7b32c` | docs(qa): record phosphate run02 setup evidence |
| `8ae61cd0` | Correct Run-02 dry P-2 empty-data oracle |
| `96e4ae6d` | Merge branch 'issues/phos-run02-setup' into issues/phos-run02-prep |
| (this commit) | PREP.md + PD-721 citation fix |

**Merge checklist** — run by the orchestrator on `96e4ae6d` (the merged branch), each with `NO_COLOR=1`, `error TS` counted:

| # | Command | Exit | Result |
|---|---|---:|---|
| 1 | `pnpm -C packages/contracts build` | 0 | PASS |
| 2 | `pnpm -C api typecheck` | 0 | PASS (0 `error TS`) |
| 3 | `pnpm -C app typecheck` | 0 | PASS |
| 4 | `pnpm exec tsc -b` (root) | 0 | PASS |
| 5 | `pnpm -C packages/contracts test` | 0 | PASS — 353/353 |
| 6 | `pnpm -C tools/e2e typecheck` | 0 | PASS |
| + | `pnpm -C api build` (nest, swc builder with `typeCheck: true`) | 0 | PASS — 0 TSC issues |
| + | `npx tsc -p api/tsconfig.build.json --noEmit` | 0 | PASS — no TS6059 |
| + | `pnpm -C app build` | 0 | PASS (existing large-chunk advisory) |

**Targeted specs re-run by the orchestrator** (own clone `tajwal_test_r02orch`, never the whole suite):

| Set | Files | Tests | Result |
|---|---:|---:|---|
| New/changed api specs (punch attribution, unauthorised-OT reconciliation, rerun carry, queue reads) | 4 | 20 | PASS |
| New/changed app specs (P-4 grouping, P-7, A-7, T-16) | 4 | 45 | PASS |
| Payroll regression for the carry-forward (`p5`/`p7` gates + `test/cases` touching settlement components, versions, recompute) | 91 | 233 (+1 skipped, 1 todo) | PASS |
| Classification / queue regression for the B6 runner change (`unauthorised_overtime`, `classification_request`, `raiseQueueItems`, `review_queue_item`) | 137 | 958 | PASS |
| Merge lane: app specs A-6/A-7/P-7/E-9 | — | 52 | PASS |
| Code lane B7: PD-708 / readiness / immutability api set | 51 | 429 | PASS (lane-run); `t06.spec.tsx` 32/32 |

**GitNexus.** Per-symbol impact before edits (lanes): LOW for `PgQueueService.list/get`, `runComputeInline`, `writePlans`, `groupSlipLines`, `LeaveTierEditor`, `fillCreateTiers`, `readDailySheetGridCell`, `createLookup`, `createType`; UNKNOWN (not in the index; callers confirmed by text search) for the new `carryForwardUnfrozenSettlementComponents`, `p7.addComponent` and the A-6/P-7 `Screen` components. **Warnings, not waived:** `detect-changes --scope compare --base-ref main` on the branch = **CRITICAL** (136 files incl. evidence, 163 symbols, 25 flows), and the enclosing `buildClassificationRunner` (where the B6 refresh lives) = **CRITICAL** (4 direct callers, 5 modules). Mitigation: the 137-file / 958-test classification and queue set above passed; `raiseQueueItems` (CRITICAL) was deliberately left untouched. The main-tree index is stale (last indexed 5035b75); rebuild after landing.

## 2. Defects

| # | Item | Status | Evidence |
|---|---|---|---|
| A | TS6059 rootDir error in `pnpm -C api build` (`api/db/seed/ids.ts`, `p1/keys.ts`) | **confirmed-fixed** on main by `a455ba4c` (`opening-balance.service` no longer imports `db/seed`) | Checklist rows 2, +api build, +`tsc -p tsconfig.build.json` |
| B1 | T-16 returned-sheet clocks in UTC (Medium) | **confirmed-fixed** (PD-712, `b30b2d9d`) | App specs segment-rows 3/3, T-2 cell 1/1, T-16 23/23; live T-2 read of E12 29 Jul = device 05:31–18:38, typed 19:00–20:00 (`data/b1-*`) |
| B2 | T-7 `unpaired_punch` list omits E20's open items (Medium) | **fixed** (product) | Root cause: the items WERE listed but carried no person — queue rows raised before the badge mapping kept `person_id` null while the punch event had it. `PgQueueService.list/get` now fills person/job no./date from the linked punch event on read. Red→green `review-queue-punch-attribution.spec.ts`; U-140 T-7 list shows E20 on 10/12/23 Jul (`data/b2-*`). Residual: PD-711's write-side refresh did not fill these rows, and the T-7 *person* filter still matches the stored column only — follow-up, not a rerun blocker |
| B3 | A-7 cannot create a zero-rate leave type (Medium) | **confirmed-fixed** (PD-710, `40676c21`) | `a07.spec.tsx` 7/7, `leave-tiers-conditional.spec.ts` 10/10; U-133 one-save create with a 0.00 % tier → 201 (`data/b3-*`) |
| B4 | P-5 has no hours field (Medium) | **by design — no change** | PRD §5.5.4: leave is held in days; one day = the roster hours of that day. E20's 5 Jul roster day = 21,600 s (6 h), so the date-only request prices exactly 6 h (`data/b4-e20-jul5-roster.json`) |
| B5 | PD-716 route for C16 (102 one-off deduction) | **route decided + 3 defects fixed** (PD-721) | A-6 sign −1 category → P-7 −102.0000 line → P-4 net −102.0000 exactly; frozen run refuses (409, PD-374). Fixed: (i) P-2 recompute dropped P-7 lines (new run = new payslip ids) — now carried from the latest preceding completed, unfrozen payment run, skipping halted/failed versions (orchestrator review finding), exactly once per version; (ii) P-4 grouped the line wrongly; (iii) P-7 did not offer July as a target period. Red→green: `settlement-components-rerun-carry.spec.ts` 2/2, `p04-group-slip-lines.spec.ts` 10/10, `p07.spec.tsx` 5/5 (`data/b5-*`, `data/delta1-*`) |
| B6 | E20 unauthorised-OT queue seconds ≠ classifier (uncertain) | **fixed** (PD-722) | Pay never reads queue seconds (classifier is the source). Defect: a re-derivation re-hit an OPEN item without refreshing its evidence, so a reviewer saw stale seconds. Now refreshed for unresolved items only; resolved history untouched (E20 21/23 Jul stay 900 s as closed history; classifier 1,320 s / 540 s is the oracle). Red→green `unauthorised-overtime-reconciliation.spec.ts` 4/4 |
| B7 | T-6 stale pair (PD-708), T-2 readiness gate, returned-sheet / client-final immutability | **confirmed-green** | 51 api spec files / 429 tests, `t06.spec.tsx` 32/32 (per-spec table in code-lane.md) |
| — | T-2 zero-height grid with 7 blockers (High, oc-s2) | confirmed-fixed on main (`670c9d72`) | oc-s2 REPORT "Fix" section |

## 3. Decisions

| Question | Options | Chosen | Reason | Source | PD | Agent-decided |
|---|---|---|---|---|---|---|
| Route for the C16 102 one-off deduction | (a) leave unsupported, reading PD-716's "P-7 reserved for end-of-service" literally; (b) P-7 فروقات line with a sign −1 A-6 category on the July payslip | **(b)** | PD-716's operative ruling (payslip deduction via an A-6 category on the run) is exactly a P-7 `settlement_component` line; the PRD screen table defines P-7 as «Settlements & فروقات» (typed ± categories) and P-12 as end-of-service assembly, so PD-716's side remark conflicts with the PRD. PD-716 text unchanged | PD-716, PRD screen table (P-7/P-12 rows), FR-PAY-8 | **PD-721** | yes — owner may overturn |
| P-7 lines on a P-2 recompute | lose / refuse / carry | **carry** from the latest preceding completed, unfrozen payment run; nothing across a frozen run | Without it a recompute silently loses a deduction; frozen = closed history (PD-374) | PD-374, PD-721 | PD-721 | yes |
| E20 unauthorised-OT seconds differing from the classifier | (a) defer as display-only; (b) fix the stale evidence on open items | **(b)**, history kept | Classifier stays the pay source; an open item showing stale seconds misleads the reviewer; resolved rows are closed history (PD-719 spirit) | PD-711, PD-718/719 | **PD-722** | yes — owner may overturn |
| Rerun oracle for E20 21/23 Jul unauthorised seconds | queue 900 s vs classifier | **classifier** (1,320 s / 540 s) | PD-722: queue seconds are reviewer evidence only | PD-722 | PD-722 | yes |
| P-5 hours field for the 6 h leave | add hours / keep days | **keep days** | PRD §5.5.4 settles it; E20 5 Jul roster is 6 h | PRD §5.5.4 | — (docs settle it) | no |
| Medium defects: fix now or defer | per item | B2 fixed, B6 fixed, B1/B3 already fixed, B4 by design | All affect the rerun's T-7 / payroll evidence; each fix is contained with red→green proof | run reports | — | yes (engineering) |
| A-7 tier schedule rule for setup | — | ANNUAL 100 % from day 1; SICK 1–14 100 %, 15–28 100 % if hospitalised, 15–28 50 % by medical committee | PRD §5.5.4 v1.1 (conditional tiers) + seed spec §2.7 (`api/db/seed/p5/leave-types.ts`); PD-698 (empty refused, 0.00 % explicit) | PRD §5.5.4, PD-698 | — | no |
| Dry P-2 expectation on an empty setup snapshot | expect July + `unapproved_days`; expect July hidden | **July hidden** (floor = current − 2 when no attendance and no accounting period); `unapproved_days` check moves to the first stage after the July import | R02-008 rule in `matrix.query.ts` / P-2 header; my first brief's expectation was wrong (oracle error, not product) | R02-008 | — | no |
| Client representative for C-1 | seeded U-171 / A-18 invite | **U-171b via A-18** (invite, activate, `external_user_link`, PHOSPHATE scope) | Seeded U-171 has no link by design (p0); R3/R4 | fix-retest R3/R4 | — | no |
| Snapshot name | `phos_run02_setup` / `tajwal_qa_phos_run02_setup` | **`tajwal_qa_phos_run02_setup`** | The guards allowlist the `tajwal_qa_` prefix | QA skill §6 | — | yes (engineering) |
| Settled owner rulings (not reopened) — expected results | — | C24: no SS on zero attendance, net 0 (PD-715 / OD-7). C16: payslip deduction (PD-716). E18 rest-day 220.1764 (PD-717). C25 daily-wage rest day ×1.0 (written rule; workbook ×1.5 is a workbook difference). Exact punch seconds, no rounding by default (PD-697) | — | DECISIONS.md | PD-697, 715–717 | no |

## 4. Open client inputs

| Input | Affects | Workaround in use (labelled) |
|---|---|---|
| Real hire dates for E18, E20, E25, E39 | C17 SS 7.5 % | Hire date **2026-06-30** via E-2, reason «workbook has no hire date; client input C17 pending» (Run-01 workaround) — C17 stays *provisional* |
| E40 (MM, no fingerprint) source attendance | C22 | None invented. Attendance as the client source provides it; C22 stays open until the client confirms the 8 h × 31 basis |
| Client's actual payment amounts | C18 / P-10 / P-12 comparison | Synthetic QA cash-channel data in P-10 (as fix-retest R2); no real amounts |
| Typed-vs-punch source evidence | F-11 differences (E04, E05, E12, E18) | System follows punch-derived exact seconds (PD-697); differences reported as F-11 open, never edited to match |
| IBANs where a bank channel is given without one | P-10 bank file | No account number invented; cash channel / missing-IBAN rows reported |

## 5. Setup script and snapshot

- **Entry point:** `qa/coverage/2026-07/phosphate/runs/2026-10-10-run-02-prep/scripts/setup-run02.sh <db>` — template0 → all migrations (head 1191) with `DATABASE_URL` set to the target → `seedThrough('p0')` only → stack on 3550/4723 behind `scripts/qa-env.sh` + `scripts/guard-db.sh` → A-13 scopes (labelled p0 workaround), A-18 U-171b, narrow idempotent loader `tools/e2e/fixtures/seed-run02-references.ts` (RC-W1…RC-W7 + 2 SS wage bounds; second run inserts 0), A-21 OT-01, A-7 tiers, A-6 C16 category, E-2 hire-date workaround, cohort world (A-1/A-2/A-5/A-11/A-15/R-1/R-2/R-5/E-7/E-3/E-2/E-9) → stop → snapshot → dry P-2 on a disposable clone. Exits non-zero on any failed readback.
- **Snapshot:** **`tajwal_qa_phos_run02_setup`** (manifest `snapshots/tajwal_qa_phos_run02_setup.json`; migration 1191; 11 persons/contracts, 1 client, 1 site, 1 department, 4 leave tiers, 11 scopes, 1 external link; attendance 0, payroll runs 0). Working DB `tajwal_qa_phos_run02` kept.
- **From scratch:** a second full build into `tajwal_qa_phos_run02_proof` matched the snapshot's deterministic readback (counts + key config, ids/timestamps excluded); proof DBs dropped.
- **vs Run-01 `setup_done`:** 29 of 39 compared counts equal; the 10 differences are explained in setup.md (linked rep, leave balances/tiers, reasons, SS bounds, C16 category, newer schema and rule set v2 draft, one Run-01 smoke-residue bank).
- The code fixes add no migration, so the snapshot (built at `6af2da29`) is valid for the merged build `96e4ae6d`.
- Shared actions added/changed: `a6.createLookup` (negative sign), `a7.createType` (explicit/scheduled/conditional tiers), `e2.correctHireDate`, `e3` job-title disambiguation, `e9` modal targets, `p2.selectPeriod` (typed missing-month result), `p7.addComponent` (new), `t2.readDailySheetGridCell`; app testids on A-6, A-7, P-7, E-9 (one name per element after the merge). Smokes `a6-negative-category`, `a7-create`, `a7-create-scheduled-type`, `e2-hire-date`, `p7-add` pass on the merged build.

## 6. Go / no-go

| Question | Answer | Evidence |
|---|---|---|
| Is the build green on the merge checklist? | **Yes**, on `issues/phos-run02-prep` @ `96e4ae6d` (main @ `bb2a4cb4` + the fixes) | §1 |
| Defects fixed / deferred / decided? | B2, B5 (+3), B6 fixed; A, B1, B3, B7 confirmed; B4 by design; none deferred | §2 |
| Client inputs still open? | 5, each with a labelled workaround; they make C17/C22/C18 provisional, they do not block the run | §4 |
| Setup reaches the snapshot from scratch? | **Yes** (proof build matched) | §5 |
| Dry P-2 behaves as the docs expect? | **Yes**: no configuration blocker, no 500; July correctly hidden until July data exists (R02-008). `unapproved_days` moves to the first post-import stage | `data/dry-p2-readiness.json` |

**Verdict: GO, on condition that the rerun runs on the build `issues/phos-run02-prep` @ `96e4ae6d` (or main after the owner merges it), starting from a clone of `tajwal_qa_phos_run02_setup`.** On main as it stands (`bb2a4cb4`), C16 would lose its −102 on a recompute and T-7 would still list E20's items with no person, so main alone is NO-GO. Points the owner may want to look at first, none of which blocks: the agent-decided PD-721/PD-722; the CRITICAL detect-changes and `buildClassificationRunner` warnings (mitigated by 958 passing classification/queue tests); and the B2 write-side residual.

**First rerun checks:** after the July import, P-2 must offer July and list `unapproved_days`; C16 is entered on P-7 after the first P-2 and must survive every later P-2 version; C24 expects net 0.

**Added 13 Oct 2026: no-holder client-station check (the PD-714 warning path, never run so far; former G-24).** Run it on a **disposable clone** of `tajwal_qa_phos_run02_setup`, never on the main run DB, because it changes the client-rep set-up. It is a behaviour check, not a money case.
1. *No holder.* In A-18, offboard U-171b with the reason «QA no-holder check». An offboarded link is not eligible (`recipient-eligibility.ts`), so the client-rep station has no eligible linked holder. **Expect:** A-14 marks the client-rep station as having no eligible representative (`ChainDetail.tsx`), and saving the chain is still allowed.
2. *Send while unstaffed.* Sign one July daily sheet in T-2 and open the send dialog. **Expect:** the warning shows on the T-2 page and in the send dialog, and sending is still allowed. In T-16, the internal approver sees the warning for the client station ahead of them, and forwarding is still allowed.
3. *No silent bypass.* After the internal approvals, the sheet waits at the client-rep station: the instance is `at_station` and the station is the client one. It is not completed. P-2 lists the day under `unapproved_days`, and billing refuses with `ApprovalChainIncomplete`.
4. *Fix by configuration, chain unchanged.* In A-18, invite a fresh representative (U-171c) for PHOSPHATE and accept the invitation. **Expect:** on a fresh read, C-1 shows the waiting sheet to U-171c as actionable. U-171c approves it, and the instance completes. Known and accepted: no arrival notice is sent retroactively (`approval.service.ts:368`), and T-16 warns only about stations *after* the current one.
5. *Optional, the alternative fix.* On a second sheet left waiting at the unstaffed station, change the live station's role in A-14 (save station) to a role an eligible representative holds. **Expect:** the waiting sheet becomes actionable for that holder, and an `audit_event` row (`entity_type = 'approval_station'`, action `update`) exists.
Record PASS/FAIL per step in the run report. A FAIL on steps 1–4 is a product defect against PD-714. It gets a new G-number, not G-24.

The rerun was not started.
