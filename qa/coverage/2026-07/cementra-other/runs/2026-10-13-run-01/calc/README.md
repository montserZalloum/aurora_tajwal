# Cementra Other — July 2026 expected values

`expected.json` is a 14-person / 20-contract oracle with 434 person-days. Each person has one `P` row contract and, where present, one concurrent `S` suffix-«1» contract. Contract records are keyed by `alias`, `contract`, and `salary_row`; person-level totals aggregate contract money while keeping one SS subscription per person. All workbook and system expected amounts are decimal strings; none is null.

## Sources and classification

- Workbook amounts and source cells: [`reference/employees.json`](../../../reference/employees.json); formula/cross-sheet evidence: [`reference/self-check.json`](../../../reference/self-check.json). `SALARY` is the payroll truth; `7_2026` disagreements stay visible as SI-003/SI-005.
- Written rules: `docs/requirements.md`, `tools/corpus/units/07-cementra.py`, and `docs/phases/DECISIONS.md`. No API, database, running-system readback or system result is used to calculate expected money.
- Contract classifications apply BR-1 to each row's own KK roster. Person/day classification is also retained under FR-EMP-16: first 8 weekday hours are basic and the remainder OT; Friday work is rest-day work. The person layer is an exposure/classification view; payroll and billing amounts price each contract.
- All paid hours use the contract row's personal hourly rate ×1.0. CONV OT-AUTH authorizes the exact workbook's row excess and accepts its Fridays. System lines expose contract basic/OT/rest amounts separately; the workbook stores all row hours × rate in SALARY AV. Any difference in category placement is flagged `owner_ruling_needed`; gross/net are unchanged.
- Allowance is computed per contract as D × dates with positive basic ÷ 26, plus unprorated BB/BC. The workbook cache precision is retained; a 1e-9 comparison tolerance is used only to avoid treating binary formula-cache representation as a business difference.
- SS: CONV SS-LIST charges 21.75 JOD once/person for C01/C04/C06/C07/C11. C02/C03/C05 are 0 by the explicit not-enrolled convention, while K-049 still requires client confirmation against BR-9a.
- Advances: CONV ADV enters only SALARY BL/BM values. July recovery is concrete; principal is installment + BQ when present, otherwise installment. Ledger-only people use 0 by ADV-LEDGER.
- Tax remains 0 by explicit G-28 convention. DD-5/G-28 mark bracket/exemption inputs unconfirmed, so the claim that all wages are below a first threshold is not established from a July payroll workbook; confirm with the accountant.
- Sick, annual leave, other deductions and holiday pay are 0 because no source inputs support amounts in this workbook. The tax/advance/hire/OT/source-mirror owner inputs remain in `owner_ruling_needed`.

## Rounding

Exact Decimal arithmetic is used with no intermediate rounding. Cached SALARY formula values retain their source precision (the allowance metadata inconsistency is SI-004). Bank net truncates toward zero to two decimal places under BR-13. Contract bank net is truncated per contract; person bank net is computed from exact person net and truncated once. The JSON retains both person and contract figures so the UI lane can compare either slip layout.

## Rebuild

```sh
/Users/montaser/projects/corex-customers/tajwal-qa-work/venv-phos/bin/python -I qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/calc/build_expected.py
```
