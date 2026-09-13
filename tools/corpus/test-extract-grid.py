#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Test: extract-grid.py writes NOTHING when validation fails.

The reviewed defect: `main()` used to write each unit's grid.json before the
global `problems` check, so a contradiction overwrote trusted committed
fixtures and only then exited 1. This test proves the atomic control flow both
ways, WITHOUT copying or editing a customer workbook: `extract_unit` is stubbed
in memory — one stub injects a contradiction through the script's own `fail()`,
the other returns clean dummy payloads — and `main()` runs against a temp `--out`.

    .venv/bin/python tools/corpus/test-extract-grid.py
"""

from __future__ import annotations

import importlib.util
import pathlib
import sys
import tempfile

sys.dont_write_bytecode = True
HERE = pathlib.Path(__file__).resolve().parent

spec = importlib.util.spec_from_file_location("extract_grid", HERE / "extract-grid.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

failures: list[str] = []


def check(label: str, cond: bool) -> None:
    print(("  ✓ " if cond else "  ✗ ") + label)
    if not cond:
        failures.append(label)


def outputs_under(root: pathlib.Path) -> list[pathlib.Path]:
    return [p for p in root.rglob("*.json")]


# ── case 1: a contradiction ⇒ exit 1 and NOT ONE output file ──
print("case 1: injected contradiction in one unit")
mod.problems.clear()
written: list[pathlib.Path] = []
real_write = mod.write


def spying_write(path: pathlib.Path, payload: dict) -> None:
    written.append(path)
    real_write(path, payload)


def dirty_extract(key: str, cfg: dict) -> dict:
    if key == "07-phosphate":  # mid-order: earlier units must NOT have been written either
        mod.fail(f"{key}: injected contradiction for the no-write test")
    return {"unit": key}


mod.extract_unit = dirty_extract
mod.controls = lambda key, grid: None
mod.write = spying_write
with tempfile.TemporaryDirectory() as tmp:
    rc = mod.main(["--out", tmp])
    check("exit code is 1", rc == 1)
    check("the contradiction is reported", any("injected contradiction" in p for p in mod.problems))
    check("write() was never reached", written == [])
    check("no output file exists", outputs_under(pathlib.Path(tmp)) == [])

# ── case 2: a clean run ⇒ all five files written, in unit order ──
print("case 2: clean run")
mod.problems.clear()
written.clear()
mod.extract_unit = lambda key, cfg: {"unit": key}
with tempfile.TemporaryDirectory() as tmp:
    rc = mod.main(["--out", tmp])
    outs = outputs_under(pathlib.Path(tmp))
    check("exit code is 0", rc == 0)
    check("all five grids written", sorted(p.parent.name for p in outs) == sorted(mod.UNITS))
    check("write order is the fixed unit order",
          [p.parent.name for p in written] == list(mod.UNITS))

mod.write = real_write

if failures:
    print(f"\n✗ {len(failures)} failure(s)")
    sys.exit(1)
print("\n✓ no-write-on-validation-failure holds both ways")
