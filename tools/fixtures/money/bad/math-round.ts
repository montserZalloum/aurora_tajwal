import type { Money } from '@tajwal/contracts'

// money-rounding: Math.round on an amount.
export function rounded(amount: Money) {
  // @ts-expect-error deliberate violation
  return Math.round(amount)
}
