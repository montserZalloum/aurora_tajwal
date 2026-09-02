import type { Money } from '@tajwal/contracts'

// money-rounding: parseFloat on a serialised amount.
export function asFloat(amount: Money) {
  return Number.parseFloat(amount.toString())
}
