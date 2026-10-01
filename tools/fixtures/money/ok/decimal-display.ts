import { Hours } from '@tajwal/contracts'

export const formattedHours = Hours.fromSeconds(3_600)
  .toDecimalHours()
  .toDecimalPlaces(1)
  .toFixed(1)
