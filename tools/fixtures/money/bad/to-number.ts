import type { DecimalValue } from '@tajwal/contracts'

// money-to-number: .toNumber() is the way back to a float.
export function asFloat(value: DecimalValue) {
  return value.toNumber()
}
