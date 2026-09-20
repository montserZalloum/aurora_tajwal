import { z } from 'zod'

export const PAGE_LIMIT_DEFAULT = 50
export const PAGE_LIMIT_MAX = 500

const intFromQuery = (value: unknown) =>
  typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value

export const pageQuerySchema = z.object({
  page: z.preprocess(intFromQuery, z.int().min(1).default(1)),
  limit: z.preprocess(
    intFromQuery,
    z.int().min(1).max(PAGE_LIMIT_MAX).default(PAGE_LIMIT_DEFAULT),
  ),
})

export type PageQuery = z.infer<typeof pageQuerySchema>
