/**
 * Re-pinned by PD-634: attendance rejection pops the current path group and returns
 * the whole daily sheet to the previous group's last station. The old worker-record
 * “sequence minus one” and parallel client_approval assertions are superseded.
 * The executable M1 cases live with the routing suite and are imported here so the
 * phase-6 case entry point continues to run its replacement invariant.
 */
import '../../workflow/approval-routing/j-reject-path.spec.js'
