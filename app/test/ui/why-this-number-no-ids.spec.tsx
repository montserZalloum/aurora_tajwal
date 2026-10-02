import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { WhyThisNumber } from '../../src/ui/Trace'

/**
 * «لماذا هذا الرقم؟» never draws a step's `ruleRef` — a rule id or a spec reference
 * means nothing to the operator (owner, 27 Sep 2026). It is shared by T-1, R-7, P-4,
 * E-10 and B-1, so one render pins all of them.
 */
afterEach(cleanup)

describe('WhyThisNumber shows no internal ids', () => {
  it('renders the step label and detail but not its ruleRef', () => {
    render(
      <WhyThisNumber
        value={12}
        kind="hours"
        steps={[
          { layer: 'استهداف', label: 'مضاعف العطل الرسمية', detail: 'المستوى: نظام', ruleRef: 'c76668f770a6f9fa61751c2e17' },
          { layer: 'ناتج', label: 'صافي المطلوب للشهر', value: 12, unit: 'ساعة', ruleRef: 'FR-ROS-3b' },
        ]}
      />,
    )
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('مضاعف العطل الرسمية')).toBeTruthy()
    expect(screen.getByText('المستوى: نظام')).toBeTruthy()
    expect(document.body.textContent).not.toContain('c76668f770a6f9fa61751c2e17')
    expect(document.body.textContent).not.toContain('FR-ROS-3b')
  })
})
