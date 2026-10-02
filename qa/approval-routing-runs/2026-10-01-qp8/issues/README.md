# Lane C issues

- [`QP8-LC-01.md`](QP8-LC-01.md) — post-completion correction leaves the approval instance completed; T-2 and P-11 do not show the day as returned/blocked.
- [`QP8-C2-01.md`](QP8-C2-01.md) — ordinary T-2 screen open does not materialize an attendance day missing its daily-sheet row.
- [`QP8-C2-02.md`](QP8-C2-02.md) — P-11 omits a derived no-chain worker-day before the period has an accounting-period id.
- [`QP8-C2-03.md`](QP8-C2-03.md) — B-1 drops the derived no-chain attendance day when there is no work-package link.

The U1 completed-row `t16.readPath` selector miss is a harness coverage limitation; P-11's first empty-row smoke result was not reproduced by the fresh shared-action read. Lane C2's B-1 no-chain omission is filed as product issue QP8-C2-03 under the requested U4 oracle; the missing work-package link is documented as the condition that caused the candidate query to drop the row. Remaining limitations are listed in `../REPORT.md` with their classes.
