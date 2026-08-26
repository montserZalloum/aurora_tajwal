import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { SCREENS } from '../nav/screens'
import { fmtDate } from '../lib/format'

/** DS-08 — dark bottom status bar. */
export function StatusBar() {
  const loc = useLocation()
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(t)
  }, [])
  const screen = SCREENS.find((s) => s.path === loc.pathname)
  const p = (v: number) => String(v).padStart(2, '0')

  return (
    <footer className="bg-slate-900 text-slate-400 h-6 px-3 flex items-center justify-between border-t border-slate-800 shrink-0 text-[10px]">
      <div className="flex items-center gap-2">
        <span className="num">الجلسة: نشطة (المستخدم 104)</span>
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
        <span className="num text-slate-300 font-bold">{fmtDate(now)} {p(now.getHours())}:{p(now.getMinutes())}</span>
      </div>
    </footer>
  )
}
