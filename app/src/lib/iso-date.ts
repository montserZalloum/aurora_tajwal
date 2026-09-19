/**
 * Date-only strings (`yyyy-MM-dd`): string/UTC arithmetic, never local-time Date
 * math — the one exception is `todayIso`, which is deliberately the operator's
 * local day.
 */

/** Today as `yyyy-MM-dd`. Business dates are Asia/Amman on the SERVER; this is only
 *  the default the operator sees before he chooses one. */
export function todayIso(): string {
  const now = new Date()
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/**
 * The day after `iso`, computed on the STRING's own calendar (UTC arithmetic on a
 * date-only value, never local time, which shifts across a DST boundary).
 *
 * DD-9: the memo day is paid at the OLD value, so a memo dated 2026-04-29 means the
 * new value starts on 2026-04-30 — the predecessor closes AT the 30th and the
 * successor opens ON it, and `[from, to)` leaves the two rows zero shared days (A8).
 */
export function dayAfter(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return ''
  const at = new Date(`${iso}T00:00:00Z`)
  at.setUTCDate(at.getUTCDate() + 1)
  return at.toISOString().slice(0, 10)
}

/** Day arithmetic in UTC — parsing `${iso}T00:00:00` is LOCAL midnight and
 *  `toISOString()` reads UTC back, so under TZ=Asia/Amman the day drifted one day per
 *  navigation step — T-2's day stepper and T-3's week stepper both had that defect, and
 *  T-3's `ym(weekDates[0])` then asked for the wrong period whenever Sunday fell on the 1st. */
export function addDaysIso(iso: string, delta: number) {
  const y = Number(iso.slice(0, 4))
  const m = Number(iso.slice(5, 7))
  const d = Number(iso.slice(8, 10))
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10)
}
export function ym(iso: string) { return iso.slice(0, 7) }
export function dayOfMonth(iso: string) { return Number(iso.slice(8, 10)) }
