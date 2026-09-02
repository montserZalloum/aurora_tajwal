import type { Money } from '@tajwal/contracts'

// money-rounding: Number() puts the amount through a float.
export function asNumber(amount: Money) {
  return Number(amount)
}
