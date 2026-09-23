import { Dec, Hours } from '@tajwal/contracts'

export class SignedSheetDecimalNotationError extends Error {
  constructor(value: string) {
    super(`signed-sheet duration '${value}' uses decimal notation; durations must be hh:mm`)
    this.name = 'SignedSheetDecimalNotationError'
  }
}

export class SignedSheetDurationFormatError extends Error {
  constructor(value: string) {
    super(`signed-sheet duration '${value}' is not valid hh:mm notation`)
    this.name = 'SignedSheetDurationFormatError'
  }
}

type SignedSheetParserShape = {
  parseDuration(text: string, params: { time_parsing: 'hh:mm'; partial_hour_unit: string }): number
}

/**
 * Signed sheets carry durations, not clock instants. Parse the colon notation exactly,
 * then quantise with Decimal before crossing back to the INTEGER SECONDS boundary. A
 * bare decimal is a named refusal because `6.3` is the historical 6:30 defect.
 */
export const signedSheetParser: SignedSheetParserShape = {
  parseDuration(text, params) {
    if (params.time_parsing !== 'hh:mm') {
      throw new SignedSheetDurationFormatError(text)
    }

    const value = text.trim()
    if (/^\d+(?:\.\d+)?$/.test(value)) {
      throw new SignedSheetDecimalNotationError(value)
    }

    const match = /^(\d+):([0-5]\d)$/.exec(value)
    if (!match) throw new SignedSheetDurationFormatError(value)
    const hoursText = match[1]
    const minutesText = match[2]
    if (hoursText === undefined || minutesText === undefined) {
      throw new SignedSheetDurationFormatError(value)
    }

    const partialHourUnit = new Dec(params.partial_hour_unit)
    if (!partialHourUnit.isFinite() || partialHourUnit.lte(0)) {
      throw new SignedSheetDurationFormatError(
        `partial_hour_unit=${params.partial_hour_unit} (must be positive)`,
      )
    }

    const rawHours = new Dec(hoursText).add(new Dec(minutesText).div(60))
    const quantisedHours = rawHours
      .div(partialHourUnit)
      .toDecimalPlaces(0, Dec.ROUND_DOWN)
      .mul(partialHourUnit)
    return Hours.fromDecimalHours(quantisedHours).seconds
  },
}
