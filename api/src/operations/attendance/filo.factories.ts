import type { FiloParser, FiloRepairer } from './index.js'
import { createFiloNightRepairer } from './ingestion/filo-repair.js'
import { createFiloXlsParser } from './ingestion/filo-xls.parser.js'

/** P3-T06 owns this file: the FILO `.xls` reader and §2.3's night re-pairing. */

export function createFiloParser(): FiloParser {
  return createFiloXlsParser()
}

export function createFiloRepairer(): FiloRepairer {
  return createFiloNightRepairer()
}
