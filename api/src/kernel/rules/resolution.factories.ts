import { createPgResolver } from './resolver.js'
import { createCompiler } from './targeting/compiler.js'
import { createPgTraceStore } from './trace.js'
import type { ExplainableResolver, TargetingCompiler, TraceStore } from './index.js'

/** Targeting, resolution and the trace (P0-T09). */

export function createTargetingCompiler(): TargetingCompiler {
  return createCompiler()
}

/**
 * Returns the ADDITIVE `ExplainableResolver` subtype (P4-FIX-04): an inferred caller
 * gets the matched-candidate evidence, and the value stays assignable wherever the
 * base `Resolver` is accepted.
 */
export function createResolver(deps: { compiler?: TargetingCompiler } = {}): ExplainableResolver {
  return createPgResolver(deps.compiler ?? createCompiler())
}

export function createTraceStore(): TraceStore {
  return createPgTraceStore()
}
