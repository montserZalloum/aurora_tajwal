import { Dec, Money, truncate } from '@tajwal/contracts'

// The one truncation function, at a declared scale (INV-6).
export function payslipLineAmount(salary: Money, denominator: string, hours: string): Money {
  return truncate(salary.div(new Dec(denominator)).mul(new Dec(hours)), 4)
}

export function netPayable(gross: Money, deductions: Money): Money {
  return truncate(gross.sub(deductions).value, 2)
}
