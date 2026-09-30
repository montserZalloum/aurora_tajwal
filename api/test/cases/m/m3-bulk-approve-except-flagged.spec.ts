/**
 * Re-pinned by PD-637: batch candidates are signed daily sheets. Flags are still
 * worker-day evidence, and any flagged worker excludes its entire sheet. The O
 * routing suite verifies the new common-route, exclusion, completion, projection,
 * and transaction rollback behavior.
 */
import '../../workflow/approval-routing/o-projection-batch.spec.js'
