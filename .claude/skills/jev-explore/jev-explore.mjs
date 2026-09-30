#!/usr/bin/env node
// jev-explore: rank the repo's files for a "where is X" question with TypeSafe Jev (via OpenRouter).
// Usage: node .claude/skills/jev-explore/jev-explore.mjs "<question>" [--top 8] [--json]
import { execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';

const MODEL = 'typesafe/jev-1.13';
const ENDPOINT = 'https://openrouter.ai/api/alpha/decisions';
const BATCH_TOKENS = 24_000; // Jev's window is 32k (state + questions); leave headroom
const GLOBS = ['api/src/**.ts', 'app/src/**.ts', 'app/src/**.tsx', 'packages/*/src/**.ts', 'docs/**.md', 'qa/**.md'];

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args.splice(i, 2)[1]; };
const json = args.includes('--json') && args.splice(args.indexOf('--json'), 1);
const top = Number(flag('--top', 8));
const question = args.join(' ').trim();
if (!question) { console.error('usage: jev-explore.mjs "<question>" [--top N] [--json]'); process.exit(2); }

// The Bash tool's shell does not load ~/.zshrc, so fall back to reading the export line from it.
let key = process.env.OPENROUTER_API_KEY;
if (!key && existsSync(`${homedir()}/.zshrc`)) {
  key = readFileSync(`${homedir()}/.zshrc`, 'utf8').match(/^export OPENROUTER_API_KEY=['"]?([^'"\s]+)/m)?.[1];
}
if (!key) { console.error('OPENROUTER_API_KEY not set'); process.exit(2); }

const root = execSync('git rev-parse --show-toplevel').toString().trim();
const files = execSync(`git ls-files ${GLOBS.map((g) => `'${g}'`).join(' ')}`, { cwd: root })
  .toString().split('\n').filter((f) => f && !f.includes('/test/') && !f.includes('/out/'));

// A card is what Jev sees per file: path + exported/re-exported symbols (code) or headings (markdown).
// Benchmarked 30 Sep: adding the leading doc comment, or a second pass over the top 25 with fuller
// cards, did not raise the top-5 hit rate (3 runs x 10 questions) — keep cards this short.
function card(path) {
  let text;
  try { text = readFileSync(`${root}/${path}`, 'utf8'); } catch { return null; }
  const bits = path.endsWith('.md')
    ? [...text.matchAll(/^#{1,3} (.+)$/gm)].map((m) => m[1])
    : [
        ...[...text.matchAll(/export (?:default )?(?:async )?(?:function|const|class|type|interface|enum) (\w+)/g)].map((m) => m[1]),
        ...[...text.matchAll(/export (?:type )?\{([^}]*)\}/g)].flatMap((m) => m[1].split(',').map((s) => s.trim().split(/\s+as\s+/).at(-1)).filter(Boolean)),
      ];
  return `${path} :: ${[...new Set(bits)].slice(0, 20).join(', ').slice(0, 400)}`;
}
const cards = files.map((f) => [f, card(f)]).filter(([, c]) => c);

const INSTR = 'Does this file (path :: exported symbols or headings) contain what answers the question? ';
const CRITERIA = { true: 'It implements, defines or enforces what the question asks about.', false: 'Unrelated or only incidental.' };
const batches = [[]];
let used = 0;
for (const c of cards) {
  const t = Math.ceil((INSTR.length + c[1].length) / 3.5) + 40;
  if (used + t > BATCH_TOKENS) { batches.push([]); used = 0; }
  batches.at(-1).push(c); used += t;
}

async function ask(batch) {
  const questions = Object.fromEntries(batch.map(([, c], i) => [`f${i}`, { type: 'noul', instructions: INSTR + c, criteria: CRITERIA }]));
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, state: { question }, questions }),
    });
    if (res.ok) {
      const body = await res.json();
      return { cost: body.usage?.cost ?? 0, scores: batch.map(([f], i) => [f, body.answers?.[`f${i}`]?.noul ?? 0]) };
    }
    if (attempt >= 2 || res.status < 429) throw new Error(`Jev ${res.status}: ${(await res.text()).slice(0, 300)}`);
    await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
  }
}

const t0 = Date.now();
const results = await Promise.all(batches.map(ask));
const ranked = results.flatMap((r) => r.scores).sort((a, b) => b[1] - a[1]);
const cost = results.reduce((s, r) => s + r.cost, 0);
// No confidence label: on the benchmark, misses had the same top score, gap and spread as hits,
// so a label would be invented. Reading the top files is the check.

const out = { question, files: ranked.slice(0, top).map(([f, p]) => ({ file: f, p })), scanned: ranked.length, batches: batches.length, ms: Date.now() - t0, cost };
if (json) console.log(JSON.stringify(out));
else {
  console.log(`${out.scanned} files · ${out.batches} calls · ${out.ms} ms · $${cost.toFixed(5)}`);
  for (const { file, p } of out.files) console.log(`${p.toFixed(2)}  ${file}`);
}
