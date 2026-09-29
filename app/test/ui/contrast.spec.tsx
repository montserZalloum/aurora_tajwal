import { render, screen } from '@testing-library/react'
import colors from 'tailwindcss/colors'
import { describe, expect, it } from 'vitest'
import { RefTag } from '../../src/ui/Badge'
import { DataTable } from '../../src/ui/DataTable'

/** BD-A08 / BD-B28, a11y-tokens §1: small text needs 4.5:1 on slate-50. */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((at) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722
}

function contrast(foreground: string, background: string): number {
  const a = luminance(foreground)
  const b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function slateToken(element: Element, kind: 'text' | 'bg'): string {
  const shade = element.className.match(new RegExp(`${kind}-slate-(\\d+)`))?.[1]
  expect(shade, `missing ${kind} slate token on ${element.outerHTML}`).toBeTruthy()
  return colors.slate[shade as keyof typeof colors.slate]
}

describe('shared small-label contrast', () => {
  it('RefTag meets normal-text contrast on its own background', () => {
    render(<RefTag>FR-EMP-1</RefTag>)
    const tag = screen.getByText('FR-EMP-1')
    expect(contrast(slateToken(tag, 'text'), slateToken(tag, 'bg'))).toBeGreaterThanOrEqual(4.5)
  })

  it.each(['Unit', 'الوحدة'])('DataTable sublabel %s meets normal-text contrast on its header', (sub) => {
    render(<DataTable cols={[{ key: 'unit', header: 'الاسم', sub, render: () => null }]} rows={[]} rowKey={() => 'row'} />)
    const label = screen.getByText(sub)
    const header = label.closest('th')!
    expect(contrast(slateToken(label, 'text'), slateToken(header, 'bg'))).toBeGreaterThanOrEqual(4.5)
  })
})
