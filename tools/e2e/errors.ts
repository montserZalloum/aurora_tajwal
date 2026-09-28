export type HarnessErrorKind =
  | 'SELECTOR_NOT_FOUND'
  | 'SELECTOR_AMBIGUOUS'
  | 'TIMEOUT'
  | 'CONFIGURATION'
  | 'BROWSER'
  | 'DATABASE'
  | 'NAVIGATION'
  | 'EVIDENCE'
  | 'IO'
  | 'AUTH_RECOVERED'
  | 'AUTOMATION'

export type ProductErrorKind = 'API_NON_2XX' | 'VISIBLE_ERROR' | 'UI_FEEDBACK_MISMATCH'

const RETRYABLE_HARNESS_KINDS = new Set<HarnessErrorKind>([
  'SELECTOR_NOT_FOUND',
  'SELECTOR_AMBIGUOUS',
  'TIMEOUT',
  'NAVIGATION',
  'AUTH_RECOVERED',
])

export class HarnessError extends Error {
  readonly kind: HarnessErrorKind
  readonly retryable: boolean

  constructor(kind: HarnessErrorKind, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'HarnessError'
    this.kind = kind
    this.retryable = RETRYABLE_HARNESS_KINDS.has(kind)
  }
}

export class ProductError extends Error {
  readonly kind: ProductErrorKind
  readonly status?: number
  readonly payload?: unknown

  constructor(
    kind: ProductErrorKind,
    message: string,
    options: { status?: number; payload?: unknown; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'ProductError'
    this.kind = kind
    this.status = options.status
    this.payload = options.payload
  }
}

export function asHarnessError(
  error: unknown,
  fallbackKind: HarnessErrorKind,
  message: string,
): HarnessError {
  if (error instanceof HarnessError) return error
  if (error instanceof Error && error.name === 'TimeoutError') {
    return new HarnessError('TIMEOUT', message, { cause: error })
  }
  return new HarnessError(fallbackKind, message, { cause: error })
}
