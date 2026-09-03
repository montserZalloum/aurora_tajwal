import type { ApprovalReopenSource } from '../index.js'
import { NoApprovals } from '../index.js'

/**
 * The adapter phase 2 wires the flip to (spec §2.3, PRD §5.2.2's «every touched approved
 * day re-enters approval at its first station»).
 *
 * The interface and the honest no-op (`NoApprovals`) already exist in `index.ts` — phases
 * 3 (approval stations) and 6 (site sign-off) are what give either method a real answer.
 * This file is the seam a later phase replaces: `createApprovalReopenSource()` is what
 * `flip.factories.ts` calls, so swapping the adapter is a one-line change here and not a
 * search across `preview.ts`/`confirm.ts` for every place `NoApprovals` was imported
 * directly.
 *
 * `preview.ts` calls `touchedApprovedDays(contract, from)` per contract in scope and folds
 * the results into `reopen_days`, naming `reopen_source` beside them — an empty list on its
 * own reads as «nothing will re-open»; beside the source's name it reads as «nothing can be
 * known yet», which is the true statement (R-6). `confirm.ts` calls `reopen(contract, from,
 * flipEventId)` per contract inside the SAME transaction as the rest of the flip, so the
 * day it touches and the decision that touched it commit or roll back together.
 */
export function createApprovalReopenSource(): ApprovalReopenSource {
  return NoApprovals
}
