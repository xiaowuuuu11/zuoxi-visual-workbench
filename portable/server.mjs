import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.join(appRoot, 'web')
const port = Number(process.env.ZOSEE_PORT || 8000)
const pocketBaseTarget = new URL(process.env.ZOSEE_PB_URL || 'http://127.0.0.1:7000')

const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

function proxy(req, res, target, stripPrefix, targetPrefix = '') {
  const upstreamPath = `${targetPrefix}${req.url.slice(stripPrefix.length) || '/'}`
  const headers = { ...req.headers, host: target.host }
  const upstream = (target.protocol === 'https:' ? https : http).request({
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port || undefined,
    method: req.method,
    path: upstreamPath,
    headers,
  }, (upstreamRes) => {
    res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers)
    upstreamRes.pipe(res)
  })
  upstream.on('error', (error) => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ error: 'proxy_error', message: error.message }))
  })
  req.pipe(upstream)
}

function serveStatic(req, res) {
  const requestPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
  const relativePath = requestPath === '/' ? 'index.html' : requestPath.replace(/^\/+/, '')
  let filePath = path.resolve(webRoot, relativePath)
  if (!filePath.startsWith(`${webRoot}${path.sep}`) && filePath !== path.join(webRoot, 'index.html')) {
    res.writeHead(403)
    res.end('Forbidden')
    return
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    filePath = path.join(webRoot, 'index.html')
  }
  const ext = path.extname(filePath).toLowerCase()
  res.writeHead(200, {
    'content-type': mimeTypes[ext] || 'application/octet-stream',
    'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
  })
  fs.createReadStream(filePath).pipe(res)
}

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: true }))
    return
  }
  if (req.url.startsWith('/__pb')) {
    proxy(req, res, pocketBaseTarget, '/__pb')
    return
  }
  if (req.url.startsWith('/__rh-ai')) {
    proxy(req, res, new URL('https://www.runninghub.ai'), '/__rh-ai', '/openapi/v2')
    return
  }
  if (req.url.startsWith('/__rh')) {
    proxy(req, res, new URL('https://www.runninghub.cn'), '/__rh', '/openapi/v2')
    return
  }
  serveStatic(req, res)
})

server.listen(port, '127.0.0.1', () => {
  console.log(`ZOSEE Workbench: http://127.0.0.1:${port}`)
})
