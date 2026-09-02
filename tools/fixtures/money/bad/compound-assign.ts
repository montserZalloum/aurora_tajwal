import { Money } from '@tajwal/contracts'

// money-arithmetic: `+=` on Money.
export function sum(amounts: readonly Money[]) {
  let running = Money.zero()
  for (const amount of amounts) {
    // @ts-expect-error deliberate violation
    running += amount
  }
  return running
}
