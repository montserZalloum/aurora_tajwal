import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Bell } from 'lucide-react'
import { SCREENS } from '../nav/screens'
import { fmtDate } from '../lib/format'
import { useMe, REALM_LABEL_AR } from '../api/auth'
import { useNotificationStream, useUnreadCount } from '../api/notifications'

/**
 * DS-08 — dark bottom status bar. gate.md §3's first manual check: "the
 * status bar shows the user and realm." `me` is undefined only before a
 * session resolves — AuthBoundary keeps this component from ever mounting
 * before that — so the placeholder below is a defensive fallback, not the
 * normal path.
 *
 * The ONE permitted addition beyond that (P6-T14, spec §5; PD-469): the
 * notification bell. `useNotificationStream()` opens the app's first and only
 * `EventSource`, on `/api/events`, for as long as `StatusBar` (the shell) is
 * mounted — closed on unmount, never reopened per navigation; `useUnreadCount()`
 * reads `GET /notifications?unread=true` and the bell shows its `unread_count`
 * (never a local count, INV-9). A pushed notification bumps the badge by
 * invalidating that read (`./api/notifications.ts`'s own module comment); the
 * bell briefly animates on the rise, purely a CSS affordance — no assertion
 * pins the animation itself, only the badge's number.
 */
export function StatusBar() {
  const loc = useLocation()
  const { data: me } = useMe()
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(t)
  }, [])

  useNotificationStream()
  const { data: unreadData } = useUnreadCount()
  const unreadCount = unreadData?.unread_count ?? 0
  const [bumped, setBumped] = useState(false)
  const prevUnread = useRef(unreadCount)
  useEffect(() => {
    if (unreadCount > prevUnread.current) {
      setBumped(true)
      const t = window.setTimeout(() => setBumped(false), 800)
      prevUnread.current = unreadCount
      return () => window.clearTimeout(t)
    }
    prevUnread.current = unreadCount
    return undefined
  }, [unreadCount])

  const screen = SCREENS.find((s) => s.path === loc.pathname)
  const p = (v: number) => String(v).padStart(2, '0')

  return (
    <footer className="bg-slate-900 text-slate-400 h-6 px-3 flex items-center justify-between border-t border-slate-800 shrink-0 text-[10px]">
      <div className="flex items-center gap-2">
        {me ? (
          <span>الجلسة: نشطة — {me.user.display_name} — {REALM_LABEL_AR[me.realm]}</span>
        ) : (
          <span>الجلسة: نشطة (المستخدم 104)</span>
        )}
        <span className="text-slate-700">•</span>
        <span className="num">Asia/Amman (UTC+03)</span>
        {screen && <>
          <span className="text-slate-700">•</span>
          <span>الشاشة: <span className="num text-slate-300 font-bold">{screen.id}</span> — المرحلة <span className="num">{screen.phase}</span></span>
        </>}
      </div>
      <div className="flex items-center gap-2">
        <span className="text-amber-400/80">بيانات تجريبية — واجهة عرض فقط</span>
        <span className="text-slate-700">•</span>
        <span className="num">قواعد الرواتب النشطة: إصدار 7</span>
        <span className="text-slate-700">•</span>
        <span className="flex items-center gap-1" title="الإشعارات غير المقروءة">
          <Bell className={`w-3 h-3 ${bumped ? 'animate-bounce text-blue-400' : 'text-slate-400'}`} />
          <span className={`num font-bold ${bumped ? 'text-blue-300' : 'text-slate-300'}`}>{unreadCount}</span>
        </span>
        <span className="text-slate-700">•</span>
        <span className="num text-slate-300 font-bold">{fmtDate(now)} {p(now.getHours())}:{p(now.getMinutes())}</span>
      </div>
    </footer>
  )
}
