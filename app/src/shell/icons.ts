import * as Lucide from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

/** Resolve an icon name from the screen registry to a Lucide component. */
export function icon(name: string): LucideIcon {
  return ((Lucide as unknown as Record<string, LucideIcon>)[name]) ?? Lucide.Circle
}
