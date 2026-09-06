/**
 * The one place a phase-3 factory with no implementation yet says so.
 *
 * Each wave-1 lane owns exactly one `*.factories.ts` file and replaces the body of its own
 * factories with the real ones. Until it does, the factory THROWS and names the task that
 * owes it — the same rule `index.ts`'s `notImplemented()` follows, and for the same reason:
 * a factory that returned a plausible empty object would let a controller answer `200 []`
 * for a service nobody has written, which is how a control comes to be present, green and
 * dead.
 */
export function owedBy(service: string, task: string, _arguments?: unknown): never {
  throw new Error(`${service} is not implemented yet — ${task} owes it`)
}
