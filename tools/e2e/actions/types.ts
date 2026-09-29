import type { Page } from 'playwright-core'
import type { E2EConfig } from '../config.js'

/**
 * How much evidence an action captures. Business actions default to 'none':
 * the scenario decides which steps prove something (setup state, a transition,
 * an outcome, a suspected defect) and asks for 'shot' or 'full' only there.
 */
export type EvidenceLevel = 'none' | 'shot' | 'full'

export interface ActionOptions {
  config?: E2EConfig
  /** Default 'none'. 'shot' = one after-screenshot; 'full' = step() before/after + trace + journey row. */
  evidence?: EvidenceLevel
  /** Evidence file stem, e.g. 'QB12-T6-E04-pair'. Required when evidence is not 'none'. */
  evidenceKey?: string
}

/** Every action receives a page that is already logged in as the owning role (loginAs). */
export type ActionPage = Page
