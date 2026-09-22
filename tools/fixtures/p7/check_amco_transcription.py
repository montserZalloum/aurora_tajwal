#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Phase 7 (P7-T03c) — falsify the AMCO daily-sheet transcription.

`api/test/fixtures/p7/amco-2026-07-daily-sheets.json` transcribes, by hand, the
IN/OUT/JOB cells of AMCO's 31 signed July-2026 daily sheets (`AMCO Housekeeping
7-2026.pdf`, pages 2-32). This script is the stand-alone falsifier for that
transcription. It never reads the workbook and never re-derives a cell: it loads
`PDF_DAYS` from the independent verification unit's script

    verification-scripts/07/amco-housekeeping/AMCO Housekeeping 7-2026.py

and checks the committed JSON against it.

What is ASSERTED (a failure here exits 1):
  (a) per day, the set of `employee_no` that worked and the set written OFF match
      `PDF_DAYS[day]['worked']` / `['off']` (the ghost "X1" — بشار ماهر مفلح المعيش,
      who is on the paper and not in the workbook — is carried as `employee_no:null`
      and listed under `unmatched`);
  (b) each worked employee's `(working, ot)` equals the verification unit's value;
  (c) each day's printed totals (headcount, working hours, OT hours, grand total)
      equal `PDF_DAYS[day]['totals']`.

What is REPORTED, not asserted (so a real disagreement is visible, never hidden):
  (d) the printed band rule — day shift OUT 17:00 ⇒ no OT, 19:00 ⇒ 2, 20:00 ⇒ 3;
      night shift 07:00 ⇒ 2, 08:00 ⇒ 3 — cross-checked against each row's OT;
  (e) the SV days printed for عبدالعال سالم عبدالرحيم علي (#27);
  (f) the 31-day grand total against the signed-paper figure 12,484.9.

Cells the JSON lists under `disagreements_with_pdf_days` are treated as expected
(the paper wins; the checker does not fail on them) and are reported as such.

Run:
    tools/corpus/.venv/bin/python tools/fixtures/p7/check_amco_transcription.py
"""

from __future__ import annotations

import importlib.util
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]

FIXTURE = ROOT / "api/test/fixtures/p7/amco-2026-07-daily-sheets.json"
VERIFIER = ROOT / "verification-scripts/07/amco-housekeeping/AMCO Housekeeping 7-2026.py"

SIGNED_PAPER_TOTAL = "12484.9"
EXPECTED_SV_DAYS = {10, 13, 17, 24, 31}
GHOST = "X1"

# (d) the printed band rule, keyed by the printed OUT (day shift) / OUT (night shift).
DAY_OUT_OT = {"17:00": 0, "19:00": 2, "20:00": 3}
NIGHT_OUT_OT = {"07:00": 2, "08:00": 3}


def load_pdf_days():
    spec = importlib.util.spec_from_file_location("amco_verifier", VERIFIER)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.PDF_DAYS


def num(value: str) -> float:
    return float(value)


def my_totals(totals: dict) -> tuple:
    return (
        int(totals["headcount"]),
        num(totals["working"]),
        num(totals["ot"]),
        num(totals["grand_total"]),
    )


def expected_for(worked: dict, no, field: str, disagreements: dict):
    """The value to check against, honouring any recorded disagreement (paper wins)."""
    pdf_val = worked[no][field]
    override = disagreements.get(("worked", no, field))
    if override is not None:
        return float(override), True
    return float(pdf_val), False


def main() -> int:
    fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
    pdf = load_pdf_days()

    disagreements: dict = {}
    listed = []
    for d in fixture.get("disagreements_with_pdf_days", []):
        listed.append(d)
        key = (d.get("scope", "worked"), d.get("employee_no"), d.get("field", "working"))
        disagreements[key] = d.get("paper")
        disagreements[("totals", d.get("day"), d.get("field", "grand_total"))] = d.get("paper")

    days = {d["day"]: d for d in fixture["days"]}
    failures: list[str] = []
    band_notes: list[str] = []
    sv_days: list[int] = []

    print("day  page  head  working     ot      grand     worked  off  checks")
    print("---  ----  ----  ---------  ------  --------  ------  ---  ------")

    grand_total = 0.0
    for day in sorted(days):
        rec = days[day]
        ref = pdf[day]
        mine_worked = {}
        mine_off = []
        for row in rec["rows"]:
            key = GHOST if row["employee_no"] is None else row["employee_no"]
            if row["off"]:
                mine_off.append(key)
            else:
                mine_worked[row["employee_no"]] = row
            if row["job"] == "SV":
                if row["employee_no"] == 27:
                    sv_days.append(day)

            # (d) report-only band cross-check
            if not row["off"] and row["out"]:
                night = (row["in"] or "").startswith("20:00")
                band = NIGHT_OUT_OT if night else DAY_OUT_OT
                got = num(row["ot"]) if row["ot"] else 0
                if row["out"] in band and band[row["out"]] != got:
                    band_notes.append(
                        f"day {day}: {row['name_en']} (#{row['employee_no']}) "
                        f"IN {row['in']} OUT {row['out']} OT {row['ot']} "
                        f"but the band rule says {band[row['out']]}"
                    )

        ok = True

        # (a) worked set + off set
        exp_worked = set(ref["worked"])
        exp_off = set(ref["off"])
        if set(mine_worked) != exp_worked:
            failures.append(
                f"day {day}: worked set differs — only-mine "
                f"{sorted(set(mine_worked) - exp_worked)}, only-pdf "
                f"{sorted(exp_worked - set(mine_worked))}"
            )
            ok = False
        if set(mine_off) != exp_off:
            failures.append(
                f"day {day}: off set differs — only-mine "
                f"{sorted(map(str, set(mine_off) - exp_off))}, only-pdf "
                f"{sorted(map(str, exp_off - set(mine_off)))}"
            )
            ok = False

        # (b) worked hours / OT, cell by cell
        for no, row in sorted(mine_worked.items()):
            exp_w, over_w = expected_for(ref["worked"], no, 0, disagreements)
            exp_o, over_o = expected_for(ref["worked"], no, 1, disagreements)
            got_w = num(row["working"])
            got_o = num(row["ot"]) if row["ot"] else 0.0
            if (got_w, got_o) != (exp_w, exp_o):
                failures.append(
                    f"day {day}: #{no} hours — paper "
                    f"({row['working']}, {row['ot']}) pdf ({exp_w}, {exp_o})"
                )
                ok = False

        # (c) printed totals
        mine_t = my_totals(rec["totals"])
        exp_t = tuple(ref["totals"])
        if mine_t != exp_t:
            failures.append(f"day {day}: totals — paper {mine_t} pdf {exp_t}")
            ok = False

        grand_total += mine_t[3]
        print(
            f"{day:>3}  {rec['page']:>4}  {mine_t[0]:>4}  {mine_t[1]:>9.1f}  "
            f"{mine_t[2]:>6.1f}  {mine_t[3]:>8.1f}  {len(mine_worked):>6}  "
            f"{len(mine_off):>3}  {'OK' if ok else 'FAIL'}"
        )

    # (e) SV days for #27, report-only
    print()
    print(f"(e) SV days printed for #27 عبدالعال سالم عبدالرحيم علي: {sorted(sv_days)}")
    print(f"    spec expects {sorted(EXPECTED_SV_DAYS)} — "
          f"{'match' if set(sv_days) == EXPECTED_SV_DAYS else 'DIFFERENT (paper) '}")

    # (d) band rule, report-only
    print()
    if band_notes:
        print(f"(d) band-rule rows to look at ({len(band_notes)}):")
        for note in band_notes:
            print(f"    {note}")
    else:
        print("(d) band rule: every printed IN/OUT agrees with its OT")

    # (f) grand total, report-only
    print()
    print(f"(f) grand total: {grand_total:.1f} vs signed paper {SIGNED_PAPER_TOTAL} — "
          f"{'match' if f'{grand_total:.1f}' == SIGNED_PAPER_TOTAL else 'DIFFERENT'}")

    if listed:
        print()
        print(f"recorded disagreements with PDF_DAYS ({len(listed)}):")
        for d in listed:
            print(f"    {d}")

    print()
    if failures:
        print(f"FAIL — {len(failures)} assertion(s) failed:")
        for fail in failures:
            print(f"    {fail}")
        return 1
    print("PASS — worked/off sets, per-employee hours and per-day totals all match PDF_DAYS.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
