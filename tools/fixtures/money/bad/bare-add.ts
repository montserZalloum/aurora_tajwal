import type { Money } from '@tajwal/contracts'

// money-arithmetic: bare `+` on Money.
export function total(a: Money, b: Money) {
  // @ts-expect-error deliberate violation; this fixture is not type-checked
  return a + b
}
