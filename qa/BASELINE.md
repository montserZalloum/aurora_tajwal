# QA baseline — frozen repository state for all QA artifacts

| Field | Value |
|---|---|
| **Baseline id** | `QA-BASELINE-1` |
| **Commit** | `8010a2735ab5d3bfd7686d69572dac8957b0149d` (`8010a27`) — *P5-FIX-14 (P-12): the assembly screen picks its person through the server-backed picker* |
| **Commit time** | 2026-09-17 23:03:50 +0300 |
| **Frozen on** | 2026-09-17 (immediately after the discovery phase; 21 commits after the discovery HEAD `6503dbf`) |
| **Branch** | `main` |
| **Build state at baseline** | P0–P2 done · P3 partial (gate RED by design) · P4 done (`c5bd8be`) · **P5 in progress** (corpus bucket-(d) burn-down; a concurrent implementation session was still committing while the baseline was chosen) · P6–P8 not started |
| **Working tree at freeze** | `M AGENTS.md`, `M CLAUDE.md` (2 lines, pre-existing, not QA's) · `?? qa/` (QA artifacts, untracked) — QA reads sources **only from the commit**, never from the working tree |
| **How QA reads the baseline** | `git worktree add --detach <scratch>/baseline 8010a27` (or `git show 8010a27:<path>`). Every pointer in `qa/modules/**` is a path + line number **at this commit**. |
| **Migrations at baseline** | 67 files, last `0518_settlement_supersession.sql` |
| **Decision record at baseline** | `docs/phases/DECISIONS.md` cites up to **PD-419**; commits `7afccd6`/`2c11e2e` cite PD-423/PD-424 which are **not yet written into DECISIONS.md** (build-record lag — see `OPEN-QUESTIONS.md` QA-79) |
| **Customer workbooks** | 15 tracked files under `docs/files-sent-from-them/` |

## File fingerprints (SHA-256 at the baseline commit)

| File | SHA-256 |
|---|---|
| `api/test/authz/matrix.ts` | `b93af712c67de39d9ecd42c3fac8c9a80b770673487484343a371159684d79ea` |
| `app/src/nav/screens.ts` | `56da4a07c0383d81a660125f57ca8cfe0543a0bc1f495dbdd4bdd9b22e61e3c3` |
| `api/src/platform/http/permission.guard.ts` | `a3a04df819c68a9b409c60f0c0c8f8fd48fafd2dd640b267c09292d8bb5aea93` |
| `docs/PRD.md` | `947363f7ce4c9c1fc987d2e7350f133fd286cba6a130770aa6ec4ba044a45a5a` |
| `docs/requirements.md` | `7f1249992af14670475fbfd01ffb7a2fdf0813ecd6b4de26cccd52d77b28bc84` |
| `docs/phases/DECISIONS.md` | `e91c15622ca3f781c560504c994a5f9f381838f2e8ac9ad2ee6c32a233f9d3fa` |

## Rules

1. Every QA artifact written after this file names `QA-BASELINE-1` in its header. When the baseline is re-frozen (e.g. after the P5 T30 gate closes), a new row `QA-BASELINE-2` is added here and artifacts are re-pointed explicitly — never silently.
2. The corpus bucket-(d) count in `QA-MASTER.md` §1a (512 at ~20:20 on 17 Sep) was measured **before** this baseline (at `500fff6…6503dbf`); it is not a baseline number. Re-measure at `8010a27` before quoting it.
3. Line-number pointers inside `qa/discovery/*` were taken at `500fff6`…`6503dbf`; the `docs/` files fingerprinted above did not change between `6503dbf` and `8010a27` except `DECISIONS.md`/`STATUS.md` (verify with `git diff 6503dbf 8010a27 --stat -- docs/`).

## Drift observed after the freeze (informational — the baseline does not move)

| When | What | Effect on QA artifacts |
|---|---|---|
| 17 Sep, during M1 | HEAD advanced to `6bab2c8` ("record T27-C4, FIX-09…FIX-17, T30a … PD-420…PD-425") — closes the DECISIONS lag noted above (QA-79) **after** the baseline | M1 pointers stay at `8010a27`; PD-420…425 are to be read when the baseline is re-frozen |
| 17 Sep, during M1 | Uncommitted working-tree changes to `api/src/kernel/audit/override.controller.ts`, `api/src/money/payroll/overrides/*`, `api/test/authz/matrix.ts` (+ `payroll.override.read`, PD-425), `app/src/api/overrides.ts`, `packages/contracts/src/payroll/overrides.ts` | The override surface (M1 §H, S-074/S-075/S-093) is being reworked by the implementation session; re-run the route scan (`scratchpad/routes.tsv` method) at the next baseline |
| 18 Sep, during M3 | HEAD advanced to `9182f11` (P5-FIX-18/FIX-19, PD-425/PD-426; the phase-5 gate run recorded **AMBER** at `722db90`; corpus reports regenerated at Σ(d) 95) | No rostering file changed between `8010a27` and `9182f11` (`git diff --stat` over `api/src/operations/rostering`, `packages/contracts/src/rostering`, migrations, seeds p2, roster pages, `gates/p2`, `cases/b`, invariants, phase-2 docs: only `matrix.ts` and `inv-12.spec.ts` differ, both payroll). M3 pointers hold at HEAD; the AMBER gate is the re-freeze trigger for M6/M7 |
| 18 Sep, during M5 | HEAD still `9182f11` (13 commits past the baseline; the phase-5 gate AMBER at `722db90`) | **No classification file differs** between `8010a27` and `9182f11` (`git diff --stat` over `api/src/operations/classification`, `packages/contracts/src/classification`, migrations, `gates/p4`, `cases/d`, `operations/classification`, `inv-01`/`inv-16`, the phase-4 docs, `requirements.md`, `PRD.md`, the T-1/T-4/T-7 pages and specs, `payroll/run/inputs.ts`: only `docs/phases/DECISIONS.md` +7, PD-420…426). M5 pointers hold at HEAD; the payroll-side facts M5 records (`QA-121`) are the first to re-read at the re-freeze. At the close of M5 the working tree carried ~84 uncommitted payroll/corpus changes from the concurrent session (`all-or-prorate.ts`, `pay_model.ts`, `api/test/corpus/*`, `tools/corpus/units/*.py`, two new `gates/p5` specs) — none classification's |
| 18 Sep, during M4 | HEAD still `9182f11` (13 commits past the baseline) | **No attendance rule differs** between `8010a27` and `9182f11` (`git diff --stat` over `api/src/operations/attendance`, `api/src/surfaces/sync`, `packages/contracts/src/attendance`, migrations, `gates/p3`, `cases/c`, `cases/l`, `inv-07/18/21`, the phase-3 docs, the T pages/specs, `app/src/pwa`, `api/db/seed/p3`, the ops docs, `requirements.md`, `PRD.md`: two files — `api/test/authz/matrix.ts` +11/−1 (`payroll.override.read`, PD-425) and `api/test/gates/p3/seed-idempotent.spec.ts` +9/−3 (`seedAll({walk:false})`, P5-T30a)). M4 pointers hold at HEAD; the working tree's ~84 uncommitted payroll/corpus changes touch no attendance path |
| 18 Sep, during M2 | HEAD advanced to `4d88e6f` (21 commits past the baseline): P5-FIX-20…26, **the phase-5 gate recorded GREEN at `7ad1799`** (PD-427…PD-443, Σ(d) 0 on all twelve units — `03e5905`), then P3-T35…T38 + P3-FIX-11 (the OOXML BioTime reader PD-444, tablet enrolment on first contact PD-445, the cold-offline session PD-446, the paste dialog's BR-16 note) and a P3-T39 gate-handoff draft | **No org/identity rule differs** between `8010a27` and `4d88e6f` (`git diff --stat` over `api/src/kernel/{org,lookups,identity}`, `money/payroll/eos`, `packages/contracts/src/{identity,org,lookups,onboarding}.ts` + `payroll/eos.ts`, migrations, `seed/p1`, `seed-data/{employees,core}.ts`, `gates/p1`, `cases/a`, `inv-08`, the A-1…A-8/E-1…E-10 pages, `app/src/api/{identity,org,onboarding,lookups}.ts`, the phase-1 docs, `requirements.md`, `PRD.md`, `matrix.ts`, `screens.ts`: two files — `api/test/authz/matrix.ts` +11/−1 (`payroll.override.read`, PD-425) and `api/db/migrations/0519_payslip_line_leave_type.sql` +56 (P5-FIX-26)). M2 pointers hold at HEAD; the baseline of record stays `8010a27`. **The re-freeze trigger named in rule 1 and in the 18 Sep M3 row has now fired**: `QA-BASELINE-2` is owed before M6/M7, and it also captures three of M4's `QA-23` items (2, 3, 4) addressed after the baseline. The working tree at the close carried uncommitted changes to `AGENTS.md`, `CLAUDE.md`, `docs/phases/STATUS.md`, the phase-3 `gate.md`/`tasks.md` and eleven regenerated corpus reports — none under an org/identity path |
