import { createServer, request as httpRequest } from 'node:http'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'

const distRoot = process.env.APP_DIST_ROOT
const port = Number(process.env.QA_APP_PORT ?? 4773)
if (!distRoot) throw new Error('APP_DIST_ROOT is required')
const mime = {
  '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff': 'font/woff', '.woff2': 'font/woff2',
}

function proxy(req, res) {
  const upstream = httpRequest({
    hostname: '127.0.0.1', port: 3600, method: req.method, path: req.url,
    headers: { ...req.headers, host: 'localhost:3600' },
  }, (upstreamRes) => {
    res.writeHead(upstreamRes.statusCode ?? 502, { ...upstreamRes.headers, 'x-qa-upstream-port': '3600' })
    upstreamRes.pipe(res)
  })
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json; charset=utf-8', 'x-qa-upstream-port': '3600' })
    res.end('{"error":"QA API upstream unavailable"}')
  })
  req.pipe(upstream)
}

function serveStatic(req, res) {
  let pathname
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname) }
  catch { res.writeHead(400).end('Bad request'); return }
  const candidate = resolve(distRoot, '.' + pathname)
  if (candidate !== distRoot && !candidate.startsWith(distRoot + sep)) { res.writeHead(403).end('Forbidden'); return }
  let file = candidate
  if (existsSync(file) && statSync(file).isDirectory()) file = resolve(file, 'index.html')
  if (!existsSync(file) || !statSync(file).isFile()) file = resolve(distRoot, 'index.html')
  if (!existsSync(file)) { res.writeHead(503).end('Built app is missing'); return }
  res.writeHead(200, { 'content-type': mime[extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': file.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600' })
  if (req.method === 'HEAD') res.end()
  else createReadStream(file).pipe(res)
}

if (!existsSync(resolve(distRoot, 'index.html'))) throw new Error('Built app entrypoint not found')
createServer((req, res) => req.url === '/api' || req.url?.startsWith('/api/') ? proxy(req, res) : serveStatic(req, res))
  .listen(port, '0.0.0.0', () => process.stdout.write('QA app listening on port ' + port + '; API proxy=3600\n'))
