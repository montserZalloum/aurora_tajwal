import { AsyncLocalStorage } from 'node:async_hooks'
import { setImmediate as tick } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { importWorkerLimit, runImportGroups } from '../../../src/operations/attendance/ingestion/import-work.js'
import { appPool } from '../../../src/platform/db/pool.js'
import { currentTx, inTransaction } from '../../../src/platform/db/tx.js'

/**
 * PD-339 / P3-T20: concurrency changes failure timing as well as performance.
 * These callbacks are controlled side effects, not seeded import outcomes. They prove
 * a worker bound, stable result order, no work after a returned failure, and protection
 * of an existing transaction. Full import, station-E, rerun and entry-date cases own
 * domain behavior. The first-error probe also proves that a later failure is observed.
 */
function latch() {
  let resolve!: () => void
  let reject!: (error: unknown) => void
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

describe('P3-T20 import worker safety (PD-339)', () => {
  let previousCapacity = 10
  beforeEach(() => {
    previousCapacity = appPool().options.max
    // Controlled configuration input: ten connections permit four independent groups.
    appPool().options.max = 10
  })
  afterEach(() => { appPool().options.max = previousCapacity })

  it('reserves nested-reader capacity and caps workers at four', () => {
    expect([1, 2, 3, 4, 5, 8, 10, 100].map(importWorkerLimit))
      .toEqual([1, 1, 1, 1, 2, 3, 4, 4])
  })

  it('bounds active groups, progresses independently, and returns results in input order', async () => {
    const gates = [latch(), latch()]
    const started: number[] = []
    const finished: number[] = []
    const running = runImportGroups([0, 1, 2], 2, async (group, index) => {
      expect(index).toBe(group)
      started.push(group)
      if (group < 2) await gates[group]!.promise
      finished.push(group)
      return `result-${group}`
    })
    // Observe rejection immediately, including the initial owedBy-style stub.
    void running.catch(() => {})
    try {
      await Promise.race([running, tick()])
      expect(started).toEqual([0, 1])
      expect(finished).toEqual([])
      gates[0]!.resolve()
      await tick()
      expect(started).toEqual([0, 1, 2])
      expect(finished).toEqual([0, 2])
      gates[1]!.resolve()
      expect(await running).toEqual(['result-0', 'result-1', 'result-2'])
      expect(finished).toEqual([0, 2, 1])
    } finally {
      for (const gate of gates) gate.resolve()
      await running.catch(() => {})
    }
  })

  it('stops dequeuing on failure and waits for an in-flight write before rejecting', async () => {
    const gates = [latch(), latch()]
    const failure = new Error('first worker failed')
    const started: number[] = []
    const writes: number[] = []
    let returned = false
    const running = runImportGroups([0, 1, 2, 3], 2, async (group) => {
      started.push(group)
      if (group < 2) await gates[group]!.promise
      writes.push(group)
    })
    void running.then(() => { returned = true }, () => { returned = true })
    try {
      await Promise.race([running, tick()])
      expect(started).toEqual([0, 1])
      gates[0]!.reject(failure)
      await tick()
      expect(returned).toBe(false)
      expect(started).toEqual([0, 1])
      expect(writes).toEqual([])
      gates[1]!.resolve()
      await expect(running).rejects.toBe(failure)
      expect(writes).toEqual([1])
      await tick()
      expect(started).toEqual([0, 1])
      expect(writes).toEqual([1])
    } finally {
      for (const gate of gates) gate.resolve()
      await running.catch(() => {})
    }
  })

  it('observes a later worker failure while preserving the first error', async () => {
    const gates = [latch(), latch()]
    const first = new Error('first failure')
    const later = new Error('later failure')
    const started: number[] = []
    const running = runImportGroups([0, 1, 2], 2, async (group) => {
      started.push(group)
      if (group < 2) await gates[group]!.promise
    })
    void running.catch(() => {})
    try {
      await Promise.race([running, tick()])
      expect(started).toEqual([0, 1])
      gates[0]!.reject(first)
      await tick()
      gates[1]!.reject(later)
      await expect(running).rejects.toBe(first)
      expect(started).toEqual([0, 1])
    } finally {
      for (const gate of gates) gate.resolve()
      await running.catch(() => {})
    }
  })

  it('runs sequentially on the same client inside an ambient transaction', async () => {
    await inTransaction(async (tx) => {
      let active = 0
      let peak = 0
      const order: number[] = []
      const result = await runImportGroups([0, 1, 2], 3, async (group) => {
        expect(currentTx()).toBe(tx)
        active += 1
        peak = Math.max(peak, active)
        await tick()
        order.push(group)
        active -= 1
        return group
      })
      expect(result).toEqual([0, 1, 2])
      expect(order).toEqual([0, 1, 2])
      expect(peak).toBe(1)
    })
  })

  it('shares permits across imports and preserves each waiting request context', async () => {
    const context = new AsyncLocalStorage<string>()
    const firstGate = latch()
    const otherGate = latch()
    const started: string[] = []
    let active = 0
    let peak = 0
    const start = (request: string) => context.run(request, () =>
      runImportGroups([0, 1, 2, 3, 4], 4, async (group) => {
        expect(context.getStore()).toBe(request)
        const key = `${request}-${group}`
        started.push(key)
        active += 1
        peak = Math.max(peak, active)
        try {
          await (started.length === 1 ? firstGate.promise : otherGate.promise)
          expect(context.getStore()).toBe(request)
          return key
        } finally {
          active -= 1
        }
      }),
    )
    const first = start('first')
    const second = start('second')
    const running = Promise.all([first, second])
    void running.catch(() => {})
    try {
      await Promise.race([running, tick()])
      expect(started).toHaveLength(4)
      expect(active).toBe(4)
      firstGate.resolve()
      await tick()
      expect(started).toHaveLength(5)
      expect(active).toBe(4)
      expect(peak).toBe(4)
      otherGate.resolve()
      expect(await running).toEqual([
        ['first-0', 'first-1', 'first-2', 'first-3', 'first-4'],
        ['second-0', 'second-1', 'second-2', 'second-3', 'second-4'],
      ])
      expect(active).toBe(0)
      expect(peak).toBe(4)
    } finally {
      firstGate.resolve()
      otherGate.resolve()
      await Promise.allSettled([first, second])
    }
  })
})
