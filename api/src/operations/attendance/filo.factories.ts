import type { FiloParser, FiloRepairer } from './index.js'
import { owedBy } from './not-implemented.js'

/** P3-T06 owns this file: the FILO `.xls` reader and §2.3's night re-pairing. */

export function createFiloParser(): FiloParser {
  return owedBy('FiloParser', 'P3-T06')
}

export function createFiloRepairer(): FiloRepairer {
  return owedBy('FiloRepairer', 'P3-T06')
}
