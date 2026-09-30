/**
 * Re-pinned by PD-651 (F-9), PD-652 (F-4), and PD-653 (F-5): attendance approval
 * chains are client-scoped, versioned on path changes, and use the configured
 * preparer/approval route. Generic scope fallback assertions from the old attendance
 * resolver are superseded by the routing contract suite.
 */
import '../../workflow/approval-routing/c-chain-config.spec.js'
