import type { DecimalValue } from '@tajwal/contracts'

// money-arithmetic: bare `*` on a Decimal.
export function scaled(rate: DecimalValue) {
  // @ts-expect-error deliberate violation
  return rate * 1.75
}
