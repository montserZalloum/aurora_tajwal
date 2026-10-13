import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { createWorkPackage } from './a3.js'

const CLIENT_ID = 'qa-dom-client'
const CONTRACT_ID = 'qa-dom-contract'
const CLIENT_NAME = 'QA DOM Client'
const CONTRACT_NUMBER = 'QA-DOM-UNIQUE-CONTRACT'
const VALID_FROM = '2026-07-01'

function markup(): string {
  return `<!doctype html><html><body>
    <main data-testid="screen-a3">
      <button type="button" data-testid="a3-create">حزمة عمل جديدة</button>
      <section data-testid="dialog-a3-create" role="dialog" aria-label="حزمة عمل جديدة" hidden>
        <select data-testid="a3-client"><option value="${CLIENT_ID}">${CLIENT_NAME}</option></select>
        <select data-testid="a3-commercial-contract"><option value="">اختر عقداً</option></select>
        <input data-testid="a3-name"><input data-testid="a3-po-number">
        <input data-testid="a3-valid-from" type="date"><input data-testid="a3-valid-to" type="date">
        <input data-testid="a3-budget"><select data-testid="a3-status"><option value="active">active</option></select>
        <button type="button" data-testid="a3-submit">حفظ الحزمة</button>
      </section>
      <output data-testid="a3-posted-contract"></output>
    </main>
    <script>
      const dialog=document.querySelector('[data-testid="dialog-a3-create"]');
      document.querySelector('[data-testid="a3-create"]').addEventListener('click',()=>dialog.hidden=false);
      document.querySelector('[data-testid="a3-client"]').addEventListener('change',async()=>{
        const response=await fetch('/api/clients/${CLIENT_ID}/commercial-contracts',{credentials:'include'});
        const body=await response.json();
        const picker=document.querySelector('[data-testid="a3-commercial-contract"]');
        for(const row of body.rows||[]){const option=document.createElement('option');option.value=row.id;option.textContent=row.contract_number||'';picker.append(option)}
      });
      document.querySelector('[data-testid="a3-submit"]').addEventListener('click',async()=>{
        const contract=document.querySelector('[data-testid="a3-commercial-contract"]').value;
        document.querySelector('[data-testid="a3-posted-contract"]').textContent=contract;
        await fetch('/api/work-packages',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({commercial_contract_id:contract})});
      });
    </script>
  </body></html>`
}

/** Exercises A-3 against a unique-number contract label that has no date suffix. */
export async function runA3ContractPickerDomSmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  try {
    const page = await browser.newPage()
    let postedContractId = ''
    await page.route('**/*', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.isNavigationRequest()) {
        await route.fulfill({ contentType: 'text/html; charset=utf-8', body: markup() })
        return
      }
      if (request.method() === 'GET' && url.pathname === `/api/clients/${CLIENT_ID}/commercial-contracts`) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rows: [{ id: CONTRACT_ID, contract_number: CONTRACT_NUMBER, valid_from: VALID_FROM }] }) })
        return
      }
      if (request.method() === 'POST' && url.pathname === '/api/work-packages') {
        const body = request.postDataJSON() as { commercial_contract_id?: string }
        postedContractId = body.commercial_contract_id ?? ''
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'qa-dom-work-package' }) })
        return
      }
      await route.fulfill({ status: 204, body: '' })
    })

    const result = await createWorkPackage(page, {
      clientName: CLIENT_NAME,
      commercialContractLabel: CONTRACT_NUMBER,
      commercialContractValidFrom: VALID_FROM,
      name: 'QA DOM package',
      validFrom: VALID_FROM,
    }, { config })
    assert.equal(result.status, 201)
    assert.equal(await page.getByTestId('a3-commercial-contract').inputValue(), CONTRACT_ID)
    assert.equal(postedContractId, CONTRACT_ID)
    await page.close()
    console.log('PASS: A-3 selected and posted the unique-number contract without requiring a date suffix in its visible label.')
  } finally {
    await browser.close()
  }
}
