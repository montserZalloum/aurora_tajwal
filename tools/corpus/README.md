# tools/corpus — the phase-5 corpus harness's Python side

This directory is **spec §6.2's layout**: the extractor that turns the twelve
customer workbooks into committed JSON fixtures, and the contract those fixtures
hold. `api/test/corpus/harness.ts` is the TypeScript half; the two implement the
SAME contract so a fixture that passes Python and fails TypeScript is impossible.

The `_smoke` fixture under `api/test/corpus/units/` is hand-written and is that
proof; the twelve real units are T24/T25's.

The run's per-unit reconciliation reports are written by the TypeScript harness to
`api/test/corpus/out/<unit>-<runId>.md` (spec §6.2, §6.4); `out/.gitkeep` keeps the
directory in the tree until the first report is committed.

## How to run

```bash
bash tools/corpus/setup.sh                 # builds tools/corpus/.venv (idempotent)
tools/corpus/.venv/bin/python tools/corpus/extract.py --list
tools/corpus/.venv/bin/python tools/corpus/extract.py --unit 05/maint
tools/corpus/.venv/bin/python tools/corpus/extract.py --unit 05/maint --dry-run --out /tmp/corpus-dry
tools/corpus/.venv/bin/python tools/corpus/extract.py --all
tools/corpus/.venv/bin/python -m pytest tools/corpus -q
```

- `--unit <05|07>/<slug>` (repeatable), `--all`, `--list`, `--dry-run`,
  `--out api/test/corpus/units`, `--files docs/files-sent-from-them`.
- `--dry-run` runs the module's implemented slice and reports the
  `NotImplementedError('P5-T24')` slices without writing and without failing.
- A real run writes `inputs.json`, `expected.json`, `exceptions.json`,
  `profile.json` and `manifest.json` with `ensure_ascii=False, sort_keys=True,
  indent=2` plus a trailing newline. Exit 1 on any contract failure, printed as
  `path: reason`.

## What a unit module must export

`tools/corpus/units/<month>-<slug>.py` (e.g. `05-maint.py`), loaded by
`extract.py` via `importlib`:

```python
def extract(workbook_path: pathlib.Path) -> fixture_contract.UnitExtract: ...
```

`UnitExtract` = `unit`, `inputs`, `expected`, `exceptions`, `profile`, `dropped`,
`sha256_of_workbook`, `script_version` (and `not_implemented`, the list of slices
a partially-landed T24/T25 module still owes — reported, not fatal, under
`--dry-run`).

**Rule 1 and rule 2 are the module's job and are not interchangeable:** `inputs`
come from the formula-less cells of the `data_only=False` load; `expected` comes
from the cached values of formula cells in the `data_only=True` load. A cell
classified as an input must not be a formula. Mutating a workbook for a
sabotage check is **XML surgery on the package, never an `openpyxl` save**
(memory `sabotage-test-needs-xml-surgery`).

## The fixture contract (mirrored in `harness.ts`'s `loadUnit`)

`fixture_contract.py` is the Python validator; `harness.ts` re-implements it.
Seven rules:

1. **MONEY IS TEXT.** Every value under a money key (`amount`, `rate`, `salary`,
   `pot`, `net`, `gross`, `allowance`, `advance`, `deduction`, `ss_*`,
   `*_amount`, `*_rate`, `personal_daily_rate`, `net_payable`, `exact`) is a
   string matching `^-?\d+(\.\d+)?$`. An int/float is a hard failure naming the
   path (README §9: «a float creeps in through Python»).
2. **SECONDS ARE EXACT.** Every `hours_by_day` cell is an integer number of
   seconds. A workbook cell with more than 2 dp of hours never becomes a
   seconds value: `hours_to_seconds()` returns reason `hours_precision` and the
   extractor records the cell under `dropped`. The Python side never `round()`s.
3. **KEYS ARE MAPPED.** Every row's `person_key` resolves through
   `profile.person_map`; an unmapped name is a failure (INV-8: the harness never
   joins on a name at run time — the map is hand-reviewed once, ghosts and twins
   explicit, null for a ghost with a note).
4. **`dropped`** entries carry `{cell|row, reason, file_value}`.
5. **`exceptions`** entries carry `{cell, person_key, column, kind ∈ {يدوية,
   محذوفة, خاصة, manual_region}, file_value, rule_value, delta, source ∈
   {report, declared_region}}` — bucket (a)'s source is the unit's
   `… — تقرير التحقق.txt` exception table.
6. **`expected`** cells are keyed `{person_key}:{column_code}` with a text value;
   the column resolves through `profile.column_map` to a `line_type`.
7. **`profile`** carries `unit`, `period`, `legal_entity_code`
   (`CORPUS-<unit>`), `ot_authorization_gate_from` (`2026-08-01`),
   `templates` (`{kind: {code, parameters}}` per spec §6.5),
   `column_map`, `person_map`, `accepted_differences`, `input_truth_label`.

## The bucket rule (spec §6.4 / PRD §8.2)

Every cell difference falls into exactly one bucket:

| Bucket | Meaning | Passes when |
|---|---|---|
| (a) | a documented manual override from the exception ledger | the system reproduced it as a flagged override with a reason, amount matching |
| (b) | one of the ten expected deltas | the delta equals the figure computed from THIS unit's fixture, to the cent |
| (c) | a rounding/rule difference traceable to a configuration choice | recorded in `profile.accepted_differences[]` with a reason |
| (d) | anything else | **a defect; blocks the phase** |

**A gate that asserts a number nobody derived is the v1.0 failure repeated**
(PRD §8.2). Rows 2, 5, 6, 7 and 10 of `api/test/corpus/expected-deltas.json` are
`computed_from_fixture`; the harness derives each figure before asserting it.

## Two binding memory notes

- **`verification-scripts-need-venv`** — the workbooks are opened only through
  `tools/corpus/.venv/bin/python`; **no system Python here has `openpyxl`**.
  `setup.sh` refuses to fall back to a system interpreter (exit 2).
- **`sabotage-test-needs-xml-surgery`** — a workbook mutation for a sabotage-style
  check is XML surgery on a copy of the package; an `openpyxl` save drops the
  formulas or the cached values and destroys the test.

Customer files in `docs/files-sent-from-them/` are read-only and are **never
committed** (CONVENTIONS §7). The JSON this directory produces is the test input;
the workbook never is.
