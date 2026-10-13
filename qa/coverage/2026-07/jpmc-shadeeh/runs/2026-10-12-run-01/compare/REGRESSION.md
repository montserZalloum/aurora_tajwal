# Shared-comparator regression (AMCO, Tadamon)

`compare_hours.py` / `compare_payslips.py` were extended for daily-wage lines in this run. AMCO and Tadamon comparisons were re-run before and
after the change; the full JSON outputs were byte-identical (SHA-256):

| Client | comparison.json SHA-256 (before = after) |
|---|---|
| AMCO | `2ff7e6298ed1557d68cc02a5e6b3bf99e701e4ce1f83ebb009d3694b189f2640` |
| Tadamon | `e9725c2e28fda54aab131475257708d7e9e3d40c713da2e3d7d80ea2be527e12` |

The JSON copies were removed to keep the run folder small; the `comparison.md` files stay under `regression-before/` and `regression-after/`.
