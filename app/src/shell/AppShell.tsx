import { Suspense } from 'react'
import { Outlet } from 'react-router-dom'
import { TopBar } from './TopBar'
import { Sidebar } from './Sidebar'
import { StatusBar } from './StatusBar'

/** DS-01 — the page never scrolls; only the regions inside it do. */
export function AppShell() {
  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-slate-100 text-slate-800 select-none font-sans text-xs">
      <TopBar />
      <div className="flex-1 flex overflow-hidden min-h-0">
        <Sidebar />
        <Suspense fallback={
          <div className="flex-1 flex items-center justify-center text-slate-400 text-xs">
            <span className="animate-pulse">…جارٍ تحميل الشاشة</span>
          </div>
        }>
          <Outlet />
        </Suspense>
      </div>
      <StatusBar />
    </div>
  )
}
