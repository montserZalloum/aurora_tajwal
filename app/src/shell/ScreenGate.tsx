import { Lock } from 'lucide-react'
import { Page, EmptyState } from '../ui/Page'
import { Badge } from '../ui/Badge'
import { useMe } from '../api/auth'
import type { ScreenDef } from '../nav/screens'

/**
 * Gates a screen's route on its `permission` (spec §5, gate.md §3): a screen
 * the sidebar did not offer should not open by URL either, or the menu's
 * filtering is theatre.
 *
 * This is still not the security boundary — the API is, and answers its own
 * 403 regardless of what this renders (spec §5's own words about the sidebar
 * apply here). So the failure mode when permissions are not yet known (no
 * session resolved — every one of the 81 render tests renders a screen's
 * component directly and never mounts this file at all, but a future caller
 * might) is to render the screen, not to lock it: a menu/route guard must
 * fail open, never invent a denial the server did not make.
 */
export function ScreenGate({ screen }: { screen: ScreenDef }) {
  const { data: me } = useMe()
  const C = screen.component

  const opens =
    me !== undefined &&
    (me.permissions.includes(screen.permission) ||
      (screen.alsoPermission !== undefined && me.permissions.includes(screen.alsoPermission)))
  if (me && !opens) {
    return <LockedScreen screen={screen} />
  }
  return <C screen={screen} />
}

/** DS-59: disabled content + a «مقفل» badge, never an error toast. */
function LockedScreen({ screen }: { screen: ScreenDef }) {
  return (
    <Page screen={screen} icon={<Lock className="w-4 h-4" />}>
      <EmptyState
        icon={<Lock className="w-5 h-5" />}
        title={
          <span className="flex items-center gap-2 justify-center">
            هذه الشاشة خارج صلاحياتك الحالية
            <Badge tone="slate">مقفل</Badge>
          </span>
        }
        hint="راجع الإدارة إذا كان عملك يتطلب الوصول إلى هذه الشاشة."
      />
    </Page>
  )
}
