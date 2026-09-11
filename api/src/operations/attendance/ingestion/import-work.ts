/** PD-339: reserve connections for nested readers; cap independent import workers at four. */
export function importWorkerLimit(_poolCapacity: number): number {
  throw new Error('P3-T20 owes bounded import scheduling')
}

/**
 * PD-339: results retain input order. On failure, stop starting groups, wait for all
 * in-flight callbacks, then rethrow the first error. An ambient transaction forces
 * sequential execution so its single client is never shared between workers.
 * Non-transactional calls share process-wide permits derived from the app pool's
 * capacity. Acquire before starting a callback and preserve its originating async
 * context. maxWorkers is a positive integer supplied by validated internal callers.
 */
export async function runImportGroups<T, R>(
  _groups: readonly T[],
  _maxWorkers: number,
  _work: (group: T, index: number) => Promise<R>,
): Promise<R[]> {
  throw new Error('P3-T20 owes bounded import scheduling')
}
