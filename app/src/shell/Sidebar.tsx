import { useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { ChevronDown, PanelRightClose, PanelRightOpen } from 'lucide-react'
import { navTree, MODULES, type ModuleKey } from '../nav/screens'
import { useMe, REALM_LABEL_AR } from '../api/auth'
import { useRoleNames } from '../api/name-resolvers'
import { icon } from './icons'
import { cn } from '../lib/utils'

/** Screens carrying a live workload counter in the nav (fake, but stable). */
const COUNTERS: Record<string, { n: number; tone: string }> = {
  'T-7': { n: 34, tone: 'bg-red-600' },
  'A-12': { n: 6, tone: 'bg-amber-500' },
  'T-12': { n: 2, tone: 'bg-red-600' },
  'P-11': { n: 3, tone: 'bg-amber-500' },
  'N-1': { n: 7, tone: 'bg-blue-600' },
  'E-5': { n: 11, tone: 'bg-amber-500' },
  'P-6': { n: 19, tone: 'bg-blue-600' },
  'T-13': { n: 8, tone: 'bg-amber-500' },
}

type NavTree = ReturnType<typeof navTree>

/**
 * The sidebar shows only screens the signed-in user's permissions allow
 * (spec §5, gate.md §3) — it is NOT the security boundary, the API is; a
 * module or group left with nothing visible disappears entirely rather than
 * render an empty heading.
 *
 * `permissions === null` means "not known yet" (no session resolved), and
 * that fails OPEN — the full tree, unfiltered — never closed: a menu must
 * never invent a denial the server has not made, and the 81 render tests
 * never establish a session at all.
 */
function filterTree(tree: NavTree, permissions: readonly string[] | null): NavTree {
  if (!permissions) return tree
  const allowed = new Set(permissions)
  return tree
    .map((m) => ({
      ...m,
      groups: m.groups
        .map((g) => ({
          ...g,
          screens: g.screens.filter(
            (s) => allowed.has(s.permission) || (s.alsoPermission !== undefined && allowed.has(s.alsoPermission)),
          ),
        }))
        .filter((g) => g.screens.length > 0),
    }))
    .filter((m) => m.groups.length > 0)
}

/** DS-05 / DS-06 — dark fixed-width sidebar on the right (RTL), grouped, with counters. */
export function Sidebar() {
  const loc = useLocation()
  const { data: me } = useMe()
  const roleNames = useRoleNames(me?.roles[0] ? [me.roles[0]] : [])
  const tree = filterTree(navTree(), me?.permissions ?? null)
  const screenCount = tree.reduce((a, m) => a + m.groups.reduce((b, g) => b + g.screens.length, 0), 0)
  const activeModule = tree.find((m) => m.groups.some((g) => g.screens.some((s) => s.path === loc.pathname)))?.module
  // PD-476 (the gate walk at 375 px): at phone width the tree starts as the 48 px rail so
  // the touch screens (S-1, C-1, C-2) get the page — one column, no horizontal scroll
  // (spec §2.10, third meeting §2.3). The rail still lists the session's screens.
  const [collapsed, setCollapsed] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768)
  const [openModules, setOpenModules] = useState<Record<string, boolean>>({
    admin: true, employee: true, roster: true, attendance: true, payroll: true, billing: true, portal: true,
  })

  if (collapsed) {
    return (
      <aside className="w-12 bg-slate-800 border-l border-slate-900 flex flex-col items-center py-2 gap-1 shrink-0">
        <button onClick={() => setCollapsed(false)} className="w-8 h-8 rounded hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center">
          <PanelRightOpen className="w-4 h-4" />
        </button>
        {tree.map((m) => {
          const I = icon(MODULES[m.module as ModuleKey].icon)
          return (
            <NavLink
              key={m.module}
              to={m.groups[0].screens[0].path}
              title={m.label}
              className={cn('w-8 h-8 rounded flex items-center justify-center transition', activeModule === m.module ? 'bg-blue-600 text-white' : 'text-slate-400 hover:bg-slate-700 hover:text-white')}
            >
              <I className="w-4 h-4" />
            </NavLink>
          )
        })}
      </aside>
    )
  }

  return (
    <aside className="w-[248px] bg-slate-800 text-slate-300 flex flex-col shrink-0 border-l border-slate-900">
      <div className="px-2.5 py-1.5 flex items-center justify-between border-b border-slate-700/60 shrink-0">
        <span className="text-[10px] font-semibold text-slate-400">شجرة الشاشات — <span className="num">{screenCount}</span> شاشة</span>
        <button onClick={() => setCollapsed(true)} className="text-slate-500 hover:text-white transition">
          <PanelRightClose className="w-3.5 h-3.5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto py-1">
        {tree.map((m) => {
          const MI = icon(MODULES[m.module as ModuleKey].icon)
          const isOpen = openModules[m.module]
          const count = m.groups.reduce((a, g) => a + g.screens.length, 0)
          return (
            <div key={m.module} className="mb-0.5">
              <button
                onClick={() => setOpenModules((o) => ({ ...o, [m.module]: !o[m.module] }))}
                className={cn(
                  'w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] font-bold transition',
                  activeModule === m.module ? 'text-white bg-slate-900/60' : 'text-slate-300 hover:bg-slate-700/50',
                )}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <MI className={cn('w-3.5 h-3.5 shrink-0', activeModule === m.module ? 'text-blue-400' : 'text-slate-500')} />
                  <span className="truncate">{m.label}</span>
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  <span className="num text-[9px] text-slate-500">{count}</span>
                  <ChevronDown className={cn('w-3 h-3 text-slate-500 transition', !isOpen && 'rotate-90')} />
                </span>
              </button>

              {isOpen && m.groups.map((g) => (
                <div key={g.label} className="pb-1">
                  <div className="px-3 pt-1.5 pb-0.5 text-[12px] text-green-500 font-bold">{g.label}</div>
                  {g.screens.map((s) => {
                    const SI = icon(s.icon)
                    const c = COUNTERS[s.id]
                    return (
                      <NavLink
                        key={s.id}
                        to={s.path}
                        className={({ isActive }) => cn(
                          'group mx-1 px-2 py-[5px] rounded flex items-center justify-between gap-1.5 text-[11px] transition',
                          isActive ? 'bg-blue-600 text-white font-bold shadow-sm' : 'text-slate-400 hover:bg-slate-700 hover:text-slate-100',
                        )}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <SI className="w-3 h-3 shrink-0 opacity-80" />
                          <span className="truncate text-white text-[12px]">{s.titleAr}</span>
                        </span>
                        <span className="flex items-center gap-1 shrink-0">
                          {c && <span className={cn('num text-[8px] text-white font-bold rounded-full px-1.5 leading-4', c.tone)}>{c.n}</span>}
                          <span className="num text-[8px] opacity-40 group-hover:opacity-70">{s.id}</span>
                        </span>
                      </NavLink>
                    )
                  })}
                </div>
              ))}
            </div>
          )
        })}
      </nav>

      {/* DS-06 — current user identity. Until the session resolves, keep the slot
          neutral so a placeholder cannot be mistaken for a signed-in account. */}
      <div className="shrink-0 border-t border-slate-700/60 p-2">
        <div className="bg-slate-900 rounded border border-slate-700 p-2">
          <div className="text-[11px] font-bold text-white truncate">{me?.user.display_name ?? '—'}</div>
          <div className="text-[10px] text-slate-400 truncate flex items-center gap-1.5">
            {me ? (
              <>
                <span className="text-slate-300">{roleNames.byId.get(me.roles[0] ?? '') ?? REALM_LABEL_AR[me.realm]}</span>
                <span>— {REALM_LABEL_AR[me.realm]}</span>
              </>
            ) : '—'}
          </div>
          <div className="mt-1 flex items-center gap-1 text-[9px] text-slate-500">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            نطاق البيانات: {me ? `${me.scopes.length} نطاق` : 'كل المواقع'}
          </div>
        </div>
      </div>
    </aside>
  )
}
