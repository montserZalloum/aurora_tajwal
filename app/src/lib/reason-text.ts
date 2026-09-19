/** §5.8 / `reasonText`: a reason must be at least three characters after trimming —
 *  "mandatory" must mean more than non-empty. For the pages that use this exact rule. */
export const REASON_MIN_LENGTH = 3
export const reasonGiven = (value: string) => value.trim().length >= REASON_MIN_LENGTH
