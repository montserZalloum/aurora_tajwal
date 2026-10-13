import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { readReturnedSegments } from './t16.js'

const worker = 'Synthetic QA worker'
const date = '2026-07-07'
const sheetMarkup = `<!doctype html><html><body><main data-testid="screen-t16">
  <section data-testid="dialog-t16-sheet">
    <table><tbody><tr data-testid="t16-worker" data-row-key="synthetic-row">
      <td>${worker}</td><td><button data-testid="t16-edit-worker" type="button">Edit</button></td>
    </tr></tbody></table>
  </section>
  <section data-testid="dialog-t16-edit" hidden>
    <div data-testid="t16-segment-row-1">
      <input data-testid="t16-edit-segment-in" value="06:03">
      <input data-testid="t16-edit-segment-out" value="12:17">
      <input data-testid="t16-segment-ends-next-day-1" type="checkbox">
      <input data-testid="t16-segment-starts-next-day-1" type="checkbox">
    </div>
    <button data-testid="dialog-cancel" type="button">Cancel</button>
  </section>
  <script>
    document.querySelector('[data-testid="t16-edit-worker"]').addEventListener('click', () => {
      document.querySelector('[data-testid="dialog-t16-edit"]').hidden = false;
    });
    document.querySelector('[data-testid="dialog-cancel"]').addEventListener('click', () => {
      document.querySelector('[data-testid="dialog-t16-edit"]').hidden = true;
    });
  </script>
</main></body></html>`

export async function runT16ReturnedSegmentEditorShotSmoke(): Promise<void> {
  const baseConfig = loadConfig()
  const runDir = mkdtempSync(path.join(os.tmpdir(), 't16-editor-shot-smoke-'))
  const config = { ...baseConfig, runDir }
  const browser = await launchBrowser(config)
  try {
    const page = await browser.newPage()
    await page.route('**/attendance/approval-inbox*', (route) => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: sheetMarkup,
    }))
    const result = await readReturnedSegments(page, {
      worker,
      date,
      department: 'Synthetic QA department',
    }, {
      config,
      evidence: 'shot',
      evidenceKey: 't16-returned-segment-editor-smoke',
    })
    const checkpoint = path.join(runDir, 'screenshots', 't16-returned-segment-editor-smoke-editor-open.png')
    assert.equal(result.segments.length, 1)
    assert.deepEqual(result.segments[0], {
      in_at: '06:03',
      out_at: '12:17',
      ends_next_day: false,
      starts_next_day: false,
    })
    assert.equal(existsSync(checkpoint), true, 'editor-open checkpoint should be saved before cancel')
    assert.ok(statSync(checkpoint).size > 0, 'editor-open checkpoint should not be empty')
    assert.deepEqual(readFileSync(checkpoint).subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    assert.equal(await page.getByTestId('dialog-t16-edit').isVisible(), false, 'read-only inspection should cancel the editor')
    await page.close()
    console.log('PASS: readReturnedSegments captures its visible modal fields before cancelling, while keeping the segment result contract unchanged.')
  } finally {
    await browser.close()
    rmSync(runDir, { recursive: true, force: true })
  }
}
