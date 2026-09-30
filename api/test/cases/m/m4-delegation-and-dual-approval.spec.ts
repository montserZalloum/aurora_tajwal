/**
 * Re-pinned by PD-654/PD-655: daily-sheet dual groups require distinct effective
 * identities, and delegated eligibility is evaluated at every station. The routing
 * suites carry the replacement cases; attendance_record action fixtures are retired.
 */
import '../../workflow/approval-routing/r-routing.spec.js'
import '../../workflow/approval-routing/s-carry-through.spec.js'
