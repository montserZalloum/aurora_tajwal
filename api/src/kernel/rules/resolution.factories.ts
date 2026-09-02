import { createPgResolver } from './resolver.js'
import { createCompiler } from './targeting/compiler.js'
import { createPgTraceStore } from './trace.js'
import type { Resolver, TargetingCompiler, TraceStore } from './index.js'

/** Targeting, resolution and the trace (P0-T09). */

export function createTargetingCompiler(): TargetingCompiler {
  return createCompiler()
}

export function createResolver(deps: { compiler?: TargetingCompiler } = {}): Resolver {
  return createPgResolver(deps.compiler ?? createCompiler())
}

export function createTraceStore(): TraceStore {
  return createPgTraceStore()
}
