import { createServer, request as httpRequest } from 'node:http'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = fileURLToPath(new URL('.', import.meta.url))
const distRoot = resolve(scriptDir, '../../../../../tajwal-qa-work/wt-r01/app/dist')
const port = Number(process.env.QA_APP_PORT ?? 4273)
const mime = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

function proxy(req, res) {
  const upstream = httpRequest({
    hostname: '127.0.0.1',
    port: 3100,
    method: req.method,
    path: req.url,
    headers: { ...req.headers, host: 'localhost:3100' },
  }, (upstreamRes) => {
    const headers = { ...upstreamRes.headers, 'x-qa-upstream-port': '3100' }
    res.writeHead(upstreamRes.statusCode ?? 502, headers)
    upstreamRes.pipe(res)
  })
  upstream.setTimeout(0)
  upstream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8', 'x-qa-upstream-port': '3100' })
    }
    res.end('{"error":"QA API upstream unavailable"}')
  })
  req.pipe(upstream)
}

function serveStatic(req, res) {
  let pathname
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
  } catch {
    res.writeHead(400).end('Bad request')
    return
  }
  const candidate = resolve(distRoot, `.${pathname}`)
  if (candidate !== distRoot && !candidate.startsWith(distRoot + sep)) {
    res.writeHead(403).end('Forbidden')
    return
  }
  let file = candidate
  if (existsSync(file) && statSync(file).isDirectory()) file = resolve(file, 'index.html')
  if (!existsSync(file) || !statSync(file).isFile()) file = resolve(distRoot, 'index.html')
  if (!existsSync(file)) {
    res.writeHead(503).end('Built app is missing')
    return
  }
  res.writeHead(200, {
    'content-type': mime[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'cache-control': file.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600',
  })
  if (req.method === 'HEAD') res.end()
  else createReadStream(file).pipe(res)
}

if (!existsSync(resolve(distRoot, 'index.html'))) {
  throw new Error('Built app entrypoint not found in app/dist')
}

createServer((req, res) => {
  if (req.url === '/api' || req.url?.startsWith('/api/')) proxy(req, res)
  else serveStatic(req, res)
}).listen(port, '0.0.0.0', () => {
  console.log(`QA app listening on http://localhost:${port}; API proxy port=3100`)
})
