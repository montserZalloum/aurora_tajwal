import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useFlash } from '../../src/lib/use-flash'

afterEach(() => vi.useRealTimers())

describe('useFlash', () => {
  it('shows the message and clears it after the configured duration', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useFlash(2600))

    act(() => result.current.flash('تم الحفظ'))
    expect(result.current.message).toBe('تم الحفظ')

    act(() => vi.advanceTimersByTime(2599))
    expect(result.current.message).toBe('تم الحفظ')

    act(() => vi.advanceTimersByTime(1))
    expect(result.current.message).toBeNull()
  })

  it('restarts the timer when a second message is flashed', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useFlash(2600))

    act(() => result.current.flash('الأول'))
    act(() => vi.advanceTimersByTime(2000))
    act(() => result.current.flash('الثاني'))

    act(() => vi.advanceTimersByTime(2599))
    expect(result.current.message).toBe('الثاني')

    act(() => vi.advanceTimersByTime(1))
    expect(result.current.message).toBeNull()
  })

  it('cancels the timer when the hook unmounts', () => {
    vi.useFakeTimers()
    const { result, unmount } = renderHook(() => useFlash(2600))

    act(() => result.current.flash('سيُلغى'))
    expect(vi.getTimerCount()).toBe(1)

    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
