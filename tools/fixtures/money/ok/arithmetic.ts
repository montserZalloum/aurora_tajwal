import { Hours, Money } from '@tajwal/contracts'

// Arithmetic through the value types only.
export function grossPay(base: Money, allowance: Money, overtime: Money): Money {
  return base.add(allowance).add(overtime)
}

export function ratePerHour(monthly: Money, hours: Hours): Money {
  return monthly.div(hours.toDecimalHours())
}

// Plain counts are plain numbers; nothing here is an amount or a duration.
export function averageOf(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length
}
