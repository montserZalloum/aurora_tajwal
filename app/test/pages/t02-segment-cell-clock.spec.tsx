import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AttendanceSegment } from '@tajwal/contracts'
import { SegmentCell } from '../../src/pages/attendance/SegmentCell'

afterEach(cleanup)

describe('T-2 SegmentCell segment clocks', () => {
  it('shows a UTC-serialized segment in Amman wall time', () => {
    const segment: AttendanceSegment = {
      pair_id: '01PAIR000000000000T2CLK1',
      in_at: '2026-09-30T16:00:00.000Z',
      out_at: '2026-09-30T17:00:00.000Z',
      origin: 'supervisor_typed',
      crosses_midnight: false,
    }

    render(<SegmentCell
      segments={[segment]}
      suggestion={[]}
      contractExempt={false}
      hasRecord
      hours="1.0"
      locked={false}
      pending={false}
      rowKey="contract|2026-10-01"
      testIds={{ in: 't2-clock-in', out: 't2-clock-out', display: 't2-clock-display', edit: 't2-clock-edit', exempt: 't2-exempt', deviceLink: 't2-device-link', splitOpen: 't2-split-open' }}
      onAccept={vi.fn()}
      onEdit={vi.fn()}
    />)

    expect(screen.getByTestId('t2-clock-in').getAttribute('value')).toBe('19:00')
    expect(screen.getByTestId('t2-clock-out').getAttribute('value')).toBe('20:00')
  })
})
