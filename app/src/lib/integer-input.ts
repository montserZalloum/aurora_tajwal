/**
 * Parse the leading signed decimal integer with the same prefix semantics as
 * `parseInt(text, 10)`, without routing an input through the float parser.
 */
export function parseIntegerInput(text: string): number {
  const match = /^\s*([+-]?\d+)/.exec(text)
  return match ? Number(match[1]) : Number.NaN
}
