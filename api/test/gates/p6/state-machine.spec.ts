/**
 * Re-pinned by PD-652: attendance routing uses allowedNext over required/skippable
 * stations. The former next/previous holding arithmetic encoded a non-holding client
 * station and has no place in the daily-sheet path; the pure replacement matrix and
 * fingerprint cases run from the routing suite below.
 */
import '../../workflow/approval-routing/route-and-fingerprint.spec.js'
