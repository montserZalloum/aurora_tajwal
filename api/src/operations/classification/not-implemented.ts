/**
 * The attendance module's throwing-stub helper, kept per module so a stub's
 * message names ITS module and the task that owes the implementation.
 *
 * Until a lane replaces the factory, the factory THROWS and names the task that
 * owes it — a factory that returned a plausible empty object would let a caller
 * answer for a service nobody has written, which is how a control comes to be
 * present, green and dead.
 */
export function owedBy(service: string, task: string, _arguments?: unknown): never {
  throw new Error(`${service} is not implemented yet — ${task} owes it`)
}
