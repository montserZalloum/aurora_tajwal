#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""The corpus extractor CLI — spec §6.2's `tools/corpus/extract.py`.

    bash tools/corpus/setup.sh
    tools/corpus/.venv/bin/python tools/corpus/extract.py --list
    tools/corpus/.venv/bin/python tools/corpus/extract.py --unit 05/maint
    tools/corpus/.venv/bin/python tools/corpus/extract.py --unit 05/maint --dry-run

It loads `units/<month>-<slug>.py` by convention, calls its
`extract(workbook_path) -> UnitExtract`, runs `fixture_contract.validate()`, and
writes the four committed JSON files plus `manifest.json`:

    api/test/corpus/units/<month>-<slug>/{inputs,expected,exceptions,profile}.json
    api/test/corpus/units/<month>-<slug>/manifest.json

THE JSON IS THE INPUT, THE WORKBOOK NEVER IS (CONVENTIONS §5, phase-3 precedent):
the customer workbooks are read-only and uncommitted; CI has no openpyxl.

NEVER `data_only=True` AND `data_only=False` INTERCHANGED (spec §6.3 rules 1–2):
`inputs` come from the formula-less cells of the `data_only=False` load; `expected`
from the cached values of formula cells in the `data_only=True` load. The unit
module owns that split; this CLI never opens a workbook itself.

Exit 0 on success, 1 on any validation failure (printed as `path: reason`), 2 on a
missing workbook or dependency.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import pathlib
import sys
from datetime import datetime, timezone

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))  # so a unit module can `import fixture_contract`

import fixture_contract  # noqa: E402  (after the sys.path insert)
import units  # noqa: E402


def _sha256(path: pathlib.Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _load_module(entry: dict) -> object | None:
    """Load `units/<month>-<slug>.py` by file path; None when T24/T25 has not landed."""
    module_path = HERE / entry["module"]
    if not module_path.exists():
        return None
    spec = importlib.util.spec_from_file_location(
        f"corpus_unit_{entry['month']}_{entry['slug'].split('/', 1)[1].replace('-', '_')}",
        module_path,
    )
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load {module_path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _write(path: pathlib.Path, payload: object) -> None:
    with path.open("w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, sort_keys=True, indent=2)
        handle.write("\n")
    print(f"  wrote {path.relative_to(ROOT)}  ({path.stat().st_size:,} bytes)")


def run_unit(
    slug: str,
    *,
    dry_run: bool,
    out_dir: pathlib.Path,
    files_dir: pathlib.Path,
) -> int:
    entry = units.UNITS.get(slug)
    if entry is None:
        print(f"unknown unit {slug!r} — see --list", file=sys.stderr)
        return 1

    module = _load_module(entry)
    if module is None:
        print(
            f"{slug}: {entry['module']} not implemented (P5-T24/T25)",
            file=sys.stderr,
        )
        return 1

    workbook = files_dir / pathlib.Path(entry["workbook"]).name
    if not workbook.exists():
        print(f"{slug}: missing workbook {workbook}", file=sys.stderr)
        return 2

    extract = module.extract(workbook)  # type: ignore[attr-defined]

    if extract.not_implemented:
        print(f"{slug}: slices still owed:")
        for line in extract.not_implemented:
            print(f"  — {line}")

    if dry_run:
        print(
            f"{slug}: dry-run — {len(extract.inputs.get('roster_patterns', []))} patterns, "
            f"{len(extract.inputs.get('employees', []))} employees, "
            f"{len(extract.expected.get('cells', {}))} expected cells, "
            f"{len(extract.dropped)} dropped, "
            f"{len(extract.not_implemented)} unimplemented slices; no files written"
        )
        return 0

    errors = fixture_contract.validate(extract)
    if errors:
        print(f"{slug}: fixture contract FAILED ({len(errors)}):", file=sys.stderr)
        for error in errors:
            print(f"  {error}", file=sys.stderr)
        return 1

    target = out_dir / f"{entry['month']}-{entry['slug'].split('/', 1)[1]}"
    target.mkdir(parents=True, exist_ok=True)
    print(f"{slug}:")
    _write(target / "inputs.json", extract.inputs)
    _write(target / "expected.json", extract.expected)
    _write(target / "exceptions.json", extract.exceptions)
    _write(target / "profile.json", extract.profile)
    _write(
        target / "manifest.json",
        {
            "unit": extract.unit,
            "workbook_sha256": extract.sha256_of_workbook,
            "extracted_at": datetime.now(timezone.utc).isoformat(),
            "extractor_sha256": _sha256(pathlib.Path(__file__)),
            "script_version": extract.script_version,
            "dropped": extract.dropped,
        },
    )
    return 0


def list_units() -> None:
    print(f"{'unit':<28} {'module':<40} {'status':<28} input truth")
    print("-" * 132)
    for slug, entry in units.UNITS.items():
        module_path = HERE / entry["module"]
        status = "implemented" if module_path.exists() else "not implemented (P5-T24/T25)"
        print(f"{slug:<28} {entry['module']:<40} {status:<28} {entry['input_truth_label']}")
    print()
    print(f"{len(units.UNITS)} units — references.md «Verification units» (6 × May + 6 × July;")
    print("07/amco-housekeeping and 07/transaction-fingerprint are the two non-payroll rows).")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--unit", action="append", default=[], help="<05|07>/<slug>, repeatable")
    parser.add_argument("--all", action="store_true", help="every registered unit")
    parser.add_argument("--list", action="store_true", help="print the unit registry")
    parser.add_argument("--dry-run", action="store_true", help="extract and report, write nothing")
    parser.add_argument(
        "--out",
        type=pathlib.Path,
        default=ROOT / "api" / "test" / "corpus" / "units",
        help="output directory for api/test/corpus/units",
    )
    parser.add_argument(
        "--files",
        type=pathlib.Path,
        default=ROOT / "docs" / "files-sent-from-them",
        help="directory holding the customer workbooks",
    )
    args = parser.parse_args(argv)

    if args.list:
        list_units()
        return 0

    selected = list(args.unit)
    if args.all:
        selected = list(units.UNITS)
    if not selected:
        parser.error("one of --list, --all or --unit is required")

    status = 0
    for slug in selected:
        status |= run_unit(slug, dry_run=args.dry_run, out_dir=args.out, files_dir=args.files)
    return status


if __name__ == "__main__":
    raise SystemExit(main())
