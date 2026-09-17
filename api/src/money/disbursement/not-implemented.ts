/**
 * The disbursement module's throwing-stub helper, kept per module so a stub's message
 * names ITS module and the task that owes the implementation. Same shape as
 * `money/payroll/not-implemented.ts` (itself the classification/attendance pattern).
 */
export function owedBy(service: string, task: string, _arguments?: unknown): never {
  throw new Error(`${service} is not implemented yet — ${task} owes it`)
}
