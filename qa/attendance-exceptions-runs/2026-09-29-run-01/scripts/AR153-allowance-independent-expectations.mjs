import { appendJourney, writeData } from './AR-lib.mjs'

function trunc4(amount, days) {
  const amountScaled = BigInt(Math.round(amount * 10_000))
  const scaledResult = amountScaled * BigInt(days) / 31n
  return `${scaledResult / 10_000n}.${String(scaledResult % 10_000n).padStart(4, '0')}`
}

const expected = {
  source: 'PD-594 in docs/phases/DECISIONS.md; the flat personal-scope rule shares one monthly amount by each contiguous segment’s calendar days; INV-6 truncates each line toward zero to four decimals.',
  period: '2026-08',
  daysInMonth: 31,
  cases: {
    C7: {
      contractAmendEffectiveFrom: '2026-08-16', scope: 'personal',
      predecessor: { allowanceAmount: 30, window: '[2026-08-01,2026-08-16)', calendarDays: 15, exact: '30 × 15/31 = 450/31', expectedLine: trunc4(30, 15) },
      successor: { allowanceAmount: 30, window: '[2026-08-16,2026-09-01)', calendarDays: 16, exact: '30 × 16/31 = 480/31', expectedLine: trunc4(30, 16) },
      expectedMonthTotal: '29.9999', note: 'two separately truncated lines total 0.0001 below 30.0000'
    },
    C4: {
      contractAmendEffectiveFrom: '2026-08-01', scope: 'personal',
      predecessor: { allowanceAmount: 30, window: 'no August live days', calendarDays: 0, expectedLine: '0.0000' },
      successor: { allowanceAmount: 30, window: '[2026-08-01,2026-09-01)', calendarDays: 31, exact: '30 × 31/31', expectedLine: '30.0000' },
      expectedMonthTotal: '30.0000'
    },
    C1: {
      allowanceAmendEffectiveFrom: '2026-08-16', scope: 'personal',
      oldAmount: { allowanceAmount: 30, window: '[2026-08-01,2026-08-16)', calendarDays: 15, exact: '30 × 15/31 = 450/31', expectedLine: trunc4(30, 15) },
      newAmount: { allowanceAmount: 40, window: '[2026-08-16,2026-09-01)', calendarDays: 16, exact: '40 × 16/31 = 640/31', expectedLine: trunc4(40, 16) },
      expectedMonthTotal: '35.1612', note: 'old and new windows are prorated separately; neither is paid in full'
    }
  }
}
writeData('AR153-allowance-independent-expectations.json', expected)
appendJourney('AR153', 'independent allowance expectation', 'QA executor', 'E2E-R02-021', 'Compute flat-personal allowance shares from the E-3 verified windows before the new post-amend P-2 payment run.', 'C7 14.5161 + 15.4838 = 29.9999; C4 successor 30.0000; C1 14.5161 + 20.6451 = 35.1612.', 'Calendar-day shares computed independently and recorded before the post-amend payment run.', 'data/AR153-allowance-independent-expectations.json', 'PASS')
console.log(JSON.stringify(expected, null, 2))
