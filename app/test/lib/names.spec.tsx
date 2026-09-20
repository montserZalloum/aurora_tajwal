import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { contractLabel } from '../../src/lib/names'
import { Name } from '../../src/ui/Name'

describe('human-name helpers', () => {
  it('builds an employment-contract summary from resolved names and a business date', () => {
    expect(
      contractLabel(
        { job_title_id: 'title-1', site_id: 'site-1', effective_from: '2026-03-01' },
        {
          jobTitles: new Map([['title-1', 'عامل نظافة']]),
          sites: new Map([['site-1', 'موقع عبدون']]),
        },
      ),
    ).toBe('عامل نظافة · موقع عبدون · منذ 01/03/2026')
  })

  it('does not promote an unresolved identifier to the primary text', () => {
    render(<Name byId={new Map()} id="site-missing" />)
    expect(screen.getByText('غير معروف')).toBeTruthy()
    expect(screen.getByText('site-missing')).toBeTruthy()
  })

  it('renders an absent reference as a dash, not as unknown', () => {
    render(<Name byId={new Map()} id={undefined} isPending />)
    expect(screen.getByText('—')).toBeTruthy()
    expect(screen.queryByText('غير معروف')).toBeNull()
  })

  it('shows an ellipsis while the catalogue is pending', () => {
    render(<Name byId={new Map()} id="site-1" isPending />)
    expect(screen.getByText('…')).toBeTruthy()
    expect(screen.queryByText('site-1')).toBeNull()
  })
})
