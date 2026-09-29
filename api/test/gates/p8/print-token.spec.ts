import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { printTokenIssueResponseSchema } from '@tajwal/contracts'
import { createPrintDataService, createReportRunService } from '../../../src/surfaces/reporting/index.js'
import { createTestApp } from '../../support/app.js'
import { reportingContext, seedReportingFixedTemplate, seedReportingWorld } from '../../fixtures/p8/reporting-world.js'
import { ownerPool } from '../../setup.js'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:27`; spec §7 security; P8-RULINGS
 * R-13/A-20 requires one use, 60 seconds, SHA-256 hash-only storage, and 401 for missing,
 * used, or expired bearer tokens. The route with no token segment is the framework's 404.
 * Owed by P8-T08/T10; a run is obtained through the run seam, never inserted as fixture data.
 */

describe('P8 one-time print token', () => {
  it('returns 404 without a token segment and 401 for an unknown token', async () => {
    const app = await createTestApp()
    try {
      const missing = await app.anonymous().get('/api/print/data')
      const response = await app.anonymous().get('/api/print/data/not-a-real-token')
      expect(missing.status).toBe(404)
      expect(response.status).toBe(401)
      expect(JSON.stringify(response.body)).not.toContain('not-a-real-token')
    } finally {
      await app.close()
    }
  })

  it('issues a 60-second token, stores only its hash, consumes it once, and never returns it with print data', async () => {
    const world = await seedReportingWorld()
    try {
      const templateId = await seedReportingFixedTemplate('profitability')
      const ctx = reportingContext(world.actorId, world.org.legalEntityId)
      const runs = createReportRunService()
      const { run_id: runId } = await runs.enqueue({ template_id: templateId, params: { period: '2026-08' }, exports: [] }, ctx)
      await runs.drainReportRuns()

      const issueStart = Date.now()
      const issued = printTokenIssueResponseSchema.parse(await createPrintDataService().issue(runId, ctx))
      const issueEnd = Date.now()
      const digest = createHash('sha256').update(issued.token).digest('hex')
      const { rows: stored } = await ownerPool().query<{ token_hash: string; expires_at: Date; consumed_at: Date | null }>(
        `SELECT token_hash, expires_at, consumed_at FROM print_token WHERE run_id = $1`, [runId],
      )
      expect(stored).toHaveLength(1)
      expect(stored[0]?.token_hash).toBe(digest)
      expect(stored[0]?.token_hash).toMatch(/^[a-f0-9]{64}$/)
      const expiresAt = Date.parse(issued.expires_at)
      // expires_at is the DATABASE's now() + 60 s (R-13); allow 1 s of host/DB clock skew.
      expect(expiresAt).toBeGreaterThanOrEqual(issueStart + 60_000 - 1_000)
      expect(expiresAt).toBeLessThanOrEqual(issueEnd + 60_000 + 1_000)
      expect(stored[0]?.consumed_at).toBeNull()
      const { rows: columns } = await ownerPool().query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'print_token'`,
      )
      expect(columns.map((column) => column.column_name)).toContain('token_hash')
      expect(columns.some((column) => column.column_name === 'token' || column.column_name === 'plaintext_token')).toBe(false)

      const consumed = await createPrintDataService().consume(issued.token)
      expect(JSON.stringify(consumed)).not.toContain(issued.token)
      const { rows: consumedState } = await ownerPool().query<{ consumed_at: Date | null }>(
        `SELECT consumed_at FROM print_token WHERE token_hash = $1`, [digest],
      )
      expect(consumedState[0]?.consumed_at).not.toBeNull()
      await expect(createPrintDataService().consume(issued.token)).rejects.toMatchObject({ status: 401 })
    } finally {
      await world.cleanup()
    }
  })

  it('returns 401 for an expired hash-only token', async () => {
    const world = await seedReportingWorld()
    try {
      const templateId = await seedReportingFixedTemplate('profitability')
      const ctx = reportingContext(world.actorId, world.org.legalEntityId)
      const runs = createReportRunService()
      const { run_id: runId } = await runs.enqueue({ template_id: templateId, params: { period: '2026-08' }, exports: [] }, ctx)
      await runs.drainReportRuns()
      const raw = 'p8-expired-token'
      const hash = createHash('sha256').update(raw).digest('hex')
      await ownerPool().query(
        `INSERT INTO print_token (token_hash, run_id, legal_entity_id, expires_at)
         VALUES ($1, $2, $3, now() - interval '1 second')`, [hash, runId, world.org.legalEntityId],
      )
      await expect(createPrintDataService().consume(raw)).rejects.toMatchObject({ status: 401 })
    } finally {
      await world.cleanup()
    }
  })
})
