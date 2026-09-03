// ok: the brands are minted through the two functions, never asserted, and combined
// with Hours' own methods — which the linter can now see through the intersection.
import { asRequiredHours, asRosterHours, Hours, unbrand } from '@tajwal/contracts'

const walked = Hours.fromSeconds(604_800)
export const matloub = asRequiredHours(walked)
export const roster = asRosterHours(walked.add(Hours.fromSeconds(43_200)))
export const ramadanDay = unbrand(matloub).scale('0.75')
