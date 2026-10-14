# Payroll and attendance comparison — Cementra Other, May 2026

Attempt 1; database snapshot `tajwal_qa_cemo05_202605_snap_computed`; audit run `01M4WX90JE4SK3DJ41QWXZMHZJ`. Expected inputs are from REF's [`calc/expected.json`](../calc/expected.json); system evidence is [`attendance.json`](../system/attendance.json) and [`payslips.json`](../system/payslips.json).

## Attendance and hours

| Comparison | Rows/cells | Match workbook | Match written rule | Result |
|---|---:|---:|---:|---|
| Person/day/class | 1,240 | 1,240 | 1,240 | 0 differences |
| Contract/day/class | 1,488 | 1,488 | 1,488 | 0 differences |
| Person payslip line quantities | 4 class totals × 10 people | — | all match | 1,912 basic h; 402 OT h; 0 rest/PH h |
| Contract payslip line quantities | 4 class totals × 12 contracts | — | all match | 2,314 total h; 1,912 basic + 402 OT |

There are 239 attendance records and 190 positive person-days. The complete hour comparison is in [`hours-person`](hours-person/comparison.md) and [`hours-per-contract`](hours-per-contract/comparison.md). The two-person attribution read-back confirms O02's 30 May S segment runs to 31 May 08:00 (16 h), is assigned to O02 S with `entry_date=2026-05-30`, and touches O02 P's 31 May 08:00 start. O04 P-end/S-start also touch at 16:00. All segments used step 1 `work_code`; no cross-contract conflict or ambiguity was found.

## Money comparison counts

| View | Compared rows | Match | Differ |
|---|---:|---:|---:|
| Person/category | 150 | 122 | 28 |
| Contract/category | 180 | 145 | 35 |

Detailed source, written-rule, and system amounts plus the per-row class are in [`stage2-cemo05-money-line-classifications.csv`](../data/stage2-cemo05-money-line-classifications.csv). Classes can overlap because one gross/net row can contain multiple causes.

## Difference causes and top rows

| Alias | Contract / row | Line | Written-rule JOD | System JOD | Difference | Class and explanation |
|---|---|---|---:|---:|---:|---|
| O06 | P / 35 | overtime | 279.00 | 0.00 | −279.00 | environment — OT authorization could not be created; G-75 candidate |
| O10 | P / 39 | overtime | 126.00 | 0.00 | −126.00 | environment — same A-17 blocker |
| O01 | P / 28 | overtime | 27.00 | 0.00 | −27.00 | environment — same A-17 blocker |
| O02 | S / 30 | overtime | 11.25 | 0.00 | −11.25 | environment — same A-17 blocker |
| O05 | P / 34 | overtime | 9.00 | 0.00 | −9.00 | environment — same A-17 blocker |
| O04 | P / 32 | income tax | 0.00 | 8.40 | +8.40 | environment — unconfirmed Jordan-2026 workaround, G-28 |
| O02 | P / 29 | advance_recovery | 150.00 | 200.00 | +50.00 | input — ADV is person-level; full 200 posts on primary P |
| O02 | S / 30 | advance_recovery | 50.00 | 0.00 | −50.00 | input — same person-level ADV ruling; person total remains 200 |
| O02 | P / 29 | allowances | 16.9355 exact | 16.9354 | −0.0001 | product — four-decimal storage; BA29=25 versus written rule is still owner-ruling-needed |
| O03 | P / 31 | allowances | 0.8065 exact | 0.8064 | −0.0001 | product — four-decimal storage; BA31=`25/21` remains owner-ruling-needed |
| O08 | P / 37 | allowances | 3.2258 exact | 3.2258 | <0.0001 | product — four-decimal storage; no two-decimal cash change |
| O09 | P / 38 | allowances | 20.9677 exact | 20.9677 | <0.0001 | product — four-decimal storage; BA38=25 remains owner-ruling-needed |

All person/category and contract/category differences are listed in the CSV. The principal amount differences are OT that remains unauthorized, O04 tax from the workaround, and O02's per-contract advance allocation under the explicit person-level ruling. SALARY AV puts basic plus same-rate OT into one amount while AW is blank/zero; the system compares the written rule as separate basic and OT lines. This is a source line-presentation inconsistency; it does not change the expected gross before authorization.

### Allowance precision and source exceptions

The active rule uses `worked_days ÷ pattern_days`; the resolved denominator is 31. Exact formula versus the system's stored 4-decimal amount is:

| Alias / row | Exact written-rule JOD | System stored JOD | Both at 2 dp | Workbook BA value | Decision |
|---|---:|---:|---:|---:|---|
| O02 P / 29 | 16.93548387 | 16.9354 | 16.94 | 25.00 | BA29 owner ruling needed |
| O02 S / 30 | 16.93548387 | 16.9354 | 16.94 | 16.93548387 | 4-decimal storage, existing G-58 |
| O03 P / 31 | 0.80645161 | 0.8064 | 0.81 | 1.19047619 (`25/21`) | BA31 owner ruling needed |
| O08 P / 37 | 3.22580645 | 3.2258 | 3.23 | 3.22580645 | 4-decimal storage, existing G-58 |
| O09 P / 38 | 20.96774194 | 20.9677 | 20.97 | 25.00 | BA38 owner ruling needed |

The four-decimal residual is below 0.0001 JOD for each row and the two-decimal rounded amount agrees. BA29/BA31/BA38 are source-specific manual/formula values retained side by side with the written rule; this run did not invent a client decision to override the rule.

### SS, advances, net, and tax

- Payslip granularity is contract-level: 12 slips / 10 people. O02 P is −15.8146 JOD, but O02's person-level summed net is +190.1208 JOD. Every person sum is nonnegative; INV-12 is satisfied.
- O02/O04/O06 each have SS pot 290 JOD, employee share 21.75 JOD, and one SS posting on the primary P slip. The system raises `pot_below_actual`; G-48 was not reproduced.
- The five May advance installments sum to 500 JOD: O02 200, O04 200, O06 100. Each recovery line is on the primary P slip. G-49 was not retested because the run executed P-2 once.
- O04 P's 8.40 JOD tax line comes from the unconfirmed Jordan-2026 workaround (G-28); classify it as environment, not a payroll defect.
- `bank_net` was excluded from the comparison adapter because the run did not close the month or create payment instructions. There is no bank-net observation.

## Decision and evidence

No payroll product defect was confirmed by a read-only DB read-back. The 402 OT hours are correctly classified and match both hour oracles, but their amount is 0 because the A-17 authorization attempt failed before submission. See [`queue dispositions`](../data/stage2-cemo05-queue-dispositions.csv), [`A-17 read-back`](../sql/1791971324537-stage2-cemo05-a17-requester-scope-blocker-readba.txt), and [`P-2 SQL`](../sql/1791971591902-stage2-cemo05-p2-one-run-readback.txt). The only new candidate is G-75 for owner review; allowance manual values remain owner-ruling-needed, and four-decimal storage is an existing G-58 behavior.
