import { Building2, Search, Bell, ChevronDown } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useState } from 'react'
import { SCREENS } from '../nav/screens'
import { useLogout } from '../api/auth'
import { cn } from '../lib/utils'

type MenuItem = { label: string; shortcut?: string; to?: string; action?: 'logout' }

const MENUS: { label: string; items: MenuItem[] }[] = [
  { label: 'ملف', items: [
    { label: 'سجل الموظفين', shortcut: 'F3', to: '/employee/list' },
    { label: 'ملف موظف جديد', shortcut: 'Ctrl+N', to: '/employee/file' },
    { label: 'الأرصدة الافتتاحية', to: '/employee/opening-balances' },
    { label: 'تسجيل الخروج', action: 'logout' },
  ]},
  { label: 'عمليات', items: [
    { label: 'شبكة الدوام الشهرية', shortcut: 'F2', to: '/attendance/monthly-grid' },
    { label: 'طوابير المراجعة', to: '/attendance/queues' },
    { label: 'تشغيل الرواتب', to: '/payroll/run' },
    { label: 'الصرف وتعليمات الدفع', to: '/payroll/disbursement' },
    { label: 'إقفال الفترة', to: '/payroll/close' },
  ]},
  { label: 'تقارير', items: [
    { label: 'مصمّم التقارير', to: '/reports/designer' },
    { label: 'مشغّل التقارير', to: '/reports/runner' },
    { label: 'سجل الاستثناءات', to: '/reports/exceptions' },
    { label: 'مستكشف التدقيق', to: '/reports/audit' },
    { label: 'الربحية', to: '/billing/profitability' },
  ]},
  { label: 'مساعدة', items: [
    { label: 'دليل الشاشات (81 شاشة)', to: '/' },
    { label: 'اختصارات لوحة المفاتيح', shortcut: '?' },
    { label: 'عن النظام — الإصدار 1.1' },
  ]},
]

/** DS-02 / DS-03 / DS-04 — dark title bar, menus, live KPIs, global search. */
export function TopBar() {
  const nav = useNavigate()
  const logout = useLogout()
  const [open, setOpen] = useState<string | null>(null)
  const [q, setQ] = useState('')

  const hits = q.trim()
    ? SCREENS.filter((s) => s.titleAr.includes(q.trim()) || s.id.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8)
    : []

  return (
    <header className="bg-slate-900 text-white shrink-0 border-b border-slate-700">
      <div className="h-9 px-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-1.5 font-bold text-slate-100 whitespace-nowrap">
            <Building2 className="w-4 h-4 text-blue-400" />
            <span>نظام تجوال لإدارة الدوام والرواتب</span>
            <span className="num text-[10px] bg-slate-800 text-slate-300 px-1.5 py-0.5 rounded border border-slate-700">v1.1</span>
          </div>
          <div className="h-3.5 w-px bg-slate-700" />
          <div className="flex items-center gap-1.5 text-[11px] text-slate-300 whitespace-nowrap">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>متصل بالقاعدة المركزية</span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {/* Global screen search */}
          <div className="relative hidden md:block">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="ابحث عن شاشة… (Ctrl+K)"
              className="bg-slate-800 border border-slate-700 rounded text-[11px] text-slate-200 placeholder:text-slate-500 pr-7 pl-2 py-1 w-56 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
            {hits.length > 0 && (
              <div className="absolute top-8 right-0 w-80 bg-white text-slate-800 border border-slate-400 rounded shadow-2xl z-50 animate-zoomIn overflow-hidden">
                {hits.map((s) => (
                  <button
                    key={s.id}
                    onMouseDown={() => { nav(s.path); setQ('') }}
                    className="w-full text-right px-2.5 py-1.5 hover:bg-blue-50 flex items-center justify-between gap-2 border-b border-slate-100 last:border-0"
                  >
                    <span className="text-[11px] font-semibold truncate">{s.titleAr}</span>
                    <span className="num text-[9px] text-blue-600 font-bold shrink-0">{s.id}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="hidden lg:flex items-center gap-3 text-slate-300 text-xs">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] text-slate-400 font-semibold">إجمالي الموظفين:</span>
              <span className="num font-bold text-white">650</span>
            </div>
            <div className="h-3 w-px bg-slate-700" />
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] text-slate-400 font-semibold">حشد الشت داون:</span>
              <span className="num font-bold text-amber-400">+456</span>
            </div>
          </div>
          <button onClick={() => nav('/portal/notifications')} className="relative text-slate-300 hover:text-white transition">
            <Bell className="w-4 h-4" />
            <span className="absolute -top-1 -left-1 num text-[8px] bg-red-600 text-white rounded-full px-1 font-bold">7</span>
          </button>
        </div>
      </div>

      {/* DS-03 — menu bar with visible shortcuts */}
      <div className="h-7 bg-slate-800 border-t border-slate-700 px-2 flex items-center gap-0.5" onMouseLeave={() => setOpen(null)}>
        {MENUS.map((m) => (
          <div key={m.label} className="relative">
            <button
              onClick={() => setOpen(open === m.label ? null : m.label)}
              onMouseEnter={() => open && setOpen(m.label)}
              className={cn('px-2.5 py-1 text-[11px] rounded transition', open === m.label ? 'bg-slate-700 text-white font-bold' : 'text-slate-300 hover:bg-slate-700')}
            >
              {m.label}
            </button>
            {open === m.label && (
              <div className="absolute top-7 right-0 min-w-[240px] bg-white text-slate-800 border border-slate-400 rounded shadow-2xl z-50 py-1 animate-zoomIn">
                {m.items.map((it) => (
                  <button
                    key={it.label}
                    disabled={it.action === 'logout' && logout.isPending}
                    onClick={() => {
                      if (it.action === 'logout') { logout.mutate() } else if (it.to) { nav(it.to) }
                      setOpen(null)
                    }}
                    className="w-full text-right px-3 py-1.5 text-[11px] hover:bg-blue-50 flex items-center justify-between gap-6 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <span>{it.label}</span>
                    {it.shortcut && <span className="num text-[9px] text-slate-400">{it.shortcut}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        <div className="flex-1" />
        <div className="hidden xl:flex items-center gap-2 text-[10px] text-slate-400 pl-2">
          <span className="num bg-slate-900 border border-slate-700 px-1.5 py-0.5 rounded text-slate-300">F2</span> إدخال دوام
          <span className="num bg-slate-900 border border-slate-700 px-1.5 py-0.5 rounded text-slate-300">F3</span> بحث بالرقم الوظيفي
          <span className="num bg-slate-900 border border-slate-700 px-1.5 py-0.5 rounded text-slate-300">Ctrl+S</span> حفظ
        </div>
        <ChevronDown className="w-3 h-3 text-slate-600 mr-1" />
      </div>
    </header>
  )
}
