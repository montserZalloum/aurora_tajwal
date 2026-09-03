// money-arithmetic: bare `+` on a BRANDED duration — invisible to the linter until
// isMoneyType learned to walk intersections (PRD-INV-22, P2-T02).
import { asRequiredHours, Hours } from '@tajwal/contracts'

const a = asRequiredHours(Hours.fromSeconds(604_800))
const b = asRequiredHours(Hours.fromSeconds(43_200))
// @ts-expect-error deliberate violation
export const total = a + b
