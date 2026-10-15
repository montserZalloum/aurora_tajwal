# Large generated files

`reference/employees.json` (39 MB) and `runs/2026-10-15-run-01/calc/expected.json` (45 MB) are committed gzipped (`*.json.gz`, 1.8 MB each).
Restore with `gunzip -k <file>.json.gz`, or regenerate: `qa/coverage/tools/shutdown_reader.py` and `runs/2026-10-15-run-01/calc/build_expected.py`.
