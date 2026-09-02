import type { Resolver, TargetingCompiler, TraceStore } from './index.js'

/** Targeting, resolution and the trace. Bodies land in P0-T09. */

export function createTargetingCompiler(): TargetingCompiler {
  throw new Error('createTargetingCompiler() is implemented by P0-T09')
}

export function createResolver(_deps: { compiler?: TargetingCompiler } = {}): Resolver {
  throw new Error('createResolver() is implemented by P0-T09')
}

export function createTraceStore(): TraceStore {
  throw new Error('createTraceStore() is implemented by P0-T09')
}
