import { z } from 'zod'
import { templateEnabled, templateMoney } from './common.js'

/**
 * Income tax (DD-5, `unconfirmed`): the brackets are parameters because they are
 * not in the corpus — the seed ships the Jordan 2026 statutory brackets from public
 * sources, tagged unconfirmed, and the run halts the tax line into a queue when the
 * bracket set is EMPTY, so the default here is the empty set, loudly.
 * `up_to: null` is the open top bracket.
 */
export const incomeTaxParameters = z.strictObject({
  enabled: templateEnabled,
  brackets: z
    .array(
      z.strictObject({
        up_to: templateMoney.nullable(),
        rate: templateMoney,
      }),
    )
    .default([]),
})
export type IncomeTaxParameters = z.infer<typeof incomeTaxParameters>
