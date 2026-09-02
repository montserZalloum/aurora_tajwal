import type { DecimalValue } from '@tajwal/contracts'

// money-rounding: .toFixed() rounds, and rounds where no policy says to.
export function display(value: DecimalValue) {
  return value.toFixed(2)
}
