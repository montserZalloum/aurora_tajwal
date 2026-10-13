/** Spec §2.17 / PD-599: kind first, then the sequence allocated under the subject lock.
 * Transaction-start timestamps are metadata, not version identities. Callers retain
 * their own subject, status and computed-slip filters (including frozen PAYMENT gates).
 */
const VERSION_PRIORITY = { audit: 1, post_audit: 2, payment: 3 } as const
type VersionKind = keyof typeof VERSION_PRIORITY

function versionColumns(alias: string): string[] {
  const prefix = alias ? `${alias}.` : ''
  const kinds = Object.entries(VERSION_PRIORITY).map(([kind, priority]) => `WHEN '${kind}' THEN ${priority}`).join(' ')
  return [`CASE ${prefix}version_kind ${kinds} END`, `${prefix}sequence`, `${prefix}id`]
}

/** Trusted SQL table aliases only; the row key can also be compared with <, >, >=. */
export function payrollVersionKey(alias = ''): string {
  return `(${versionColumns(alias).join(', ')})`
}

export function payrollVersionOrder(alias = '', direction: 'ASC' | 'DESC' = 'DESC'): string {
  return versionColumns(alias).map(column => `${column} ${direction}`).join(', ')
}

export function comparePayrollVersionsNewestFirst(
  a: { version_kind: VersionKind; sequence: number; id: string },
  b: { version_kind: VersionKind; sequence: number; id: string },
): number {
  return VERSION_PRIORITY[b.version_kind] - VERSION_PRIORITY[a.version_kind]
    || b.sequence - a.sequence
    || b.id.localeCompare(a.id)
}
