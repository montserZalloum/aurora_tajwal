import { DomainError } from '@tajwal/contracts'
/**
 * A tiny process-level hook registry — the shared shape behind P4-FIX-12a's attendance
 * classification trigger, and generic on purpose because two later repairs (rule activation,
 * and the roster / holiday / authorisation writers) reuse it.
 *
 * WHY A REGISTRY AND NOT AN EVENT BUS, AND WHY IT IS KEYED BY CONSUMER. This mirrors
 * `registerRefreshDrainHook` (`operations/rostering/projections/drain.ts`, PD-335): the
 * consumer registers once per process at boot, never from a request, and the registration is
 * keyed by a consumer name so a second `register` REPLACES the first rather than adding a
 * duplicate. That matters because `createTestApp()` compiles `AppModule` once per spec file —
 * a name-keyed registry is idempotent across those constructions, while an append-only list
 * would run the same consumer twice.
 *
 * DEPENDENCY-FREE ON PURPOSE. This owns no concept of transactions, legal entities or
 * classification; the event and result types are the caller's. `run` awaits the registered
 * hooks SEQUENTIALLY in registration order on the caller's own transaction and lets the first
 * error propagate — so a hook that throws rolls the caller's transaction back exactly as the
 * caller's own failure would, which is the whole reason a hook runs inside the write.
 */

export type Hook<TEvent, TResult> = (event: TEvent) => Promise<TResult>

export type HookRegistry<TEvent, TResult = unknown> = {
  /**
   * Installs (or replaces) one consumer's hook, returning the hook it replaced, or
   * `undefined` when this consumer had none. The returned previous hook is the registry's
   * only memory: a caller that registered a temporary one can put back exactly what was
   * there.
   */
  register(consumer: string, hook: Hook<TEvent, TResult>): Hook<TEvent, TResult> | undefined
  /** Removes a consumer's hook. Production never calls it; a spec that registered a spy
   *  over nothing restores the registry with it. */
  unregister(consumer: string): void
  /** Runs every registered hook, sequentially, in registration order; the first error
   *  propagates to the caller. */
  run(event: TEvent): Promise<TResult[]>
}

export function createHookRegistry<TEvent, TResult = unknown>(
  name: string,
): HookRegistry<TEvent, TResult> {
  const hooks = new Map<string, Hook<TEvent, TResult>>()

  return {
    register(consumer, hook) {
      const previous = hooks.get(consumer)
      hooks.set(consumer, hook)
      return previous
    },

    unregister(consumer) {
      hooks.delete(consumer)
    },

    async run(event) {
      const results: TResult[] = []
      for (const hook of hooks.values()) {
        try {
          results.push(await hook(event))
        } catch (error) {
          // A DomainError is a consumer's ANSWER, not its failure — a `before_*` hook is a
          // policy point (P6-T11b: the close policy refusing a proposer, 403) and its
          // refusal reaches the client as itself, in the envelope, and rolls the caller's
          // transaction back like any other throw.
          if (error instanceof DomainError) throw error
          // Anything else is a defect. The registry is named — a write that 500s because a
          // later consumer's hook threw must say WHICH registry failed. The cause travels
          // with it, and the throw still rolls the caller's transaction back: a genuine
          // defect is never swallowed.
          throw new Error(`${name}: a registered hook failed`, { cause: error })
        }
      }
      return results
    },
  }
}
