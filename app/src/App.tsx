import { Routes, Route, Navigate } from 'react-router-dom'
import { AppShell } from './shell/AppShell'
import { ScreenGate } from './shell/ScreenGate'
import { SCREENS } from './nav/screens'
import Home from './pages/Home'

export default function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<Home />} />
        {SCREENS.map((s) => (
          <Route key={s.id} path={s.path} element={<ScreenGate screen={s} />} />
        ))}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
