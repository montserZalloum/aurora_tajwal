/**
 * Re-pinned by PD-632 (F-9), PD-633 (F-4), and PD-634 (F-5): attendance approval
 * chains are client-scoped, versioned on path changes, and use the configured
 * preparer/approval route. Generic scope fallback assertions from the old attendance
 * resolver are superseded by the routing contract suite.
 */
import '../../workflow/approval-routing/c-chain-config.spec.js'
