import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { createServer as createHttpServer, request } from 'node:http'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { generateSecretKey, getPublicKey, nip19 } from 'nostr-tools'
import { createServer } from 'vite'

const host = '127.0.0.1'
const origin = 'http://127.0.0.1:18780'
const relay = 'ws://127.0.0.1:18780'
const copies = process.argv.includes('--copies') ? [18782, 18783] : []
const data = mkdtempSync(join(tmpdir(), 'nostube-upload-'))
const key = generateSecretKey()
const writer = getPublicKey(key)
const backends = []
process.on('exit', () => {
  for (const backend of backends) backend.kill()
  rmSync(data, { recursive: true, force: true })
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0))
writeFileSync(join(data, 'writer.txt'), nip19.nsecEncode(key), { mode: 0o600 })

async function startBackend(publicOrigin, port) {
  const dir = join(data, String(port))
  mkdirSync(dir)
  writeFileSync(
    join(dir, 'config.toml'),
    `revision = 1
origin = "${publicOrigin}"
title = "Local upload test"
reach = "private"
creators = ["${writer}"]
allowed_writers = ["${writer}"]
video_sources = ["${relay}"]
interaction_relays = ["${relay}"]
profile_relays = []
signer_relays = []
[search]
mode = "off"
[tls]
mode = "proxy"
port = ${port}
`
  )
  // Never print the one-time admin setup token.
  const backend = spawn('../server/target/debug/nostube-server', ['--bind', host, '--data', dir], {
    stdio: 'ignore',
  })
  backends.push(backend)
  backend.on('error', () => {
    console.error('Build the debug nostube-server binary first.')
    process.exit(1)
  })
  backend.on('exit', () => {
    console.error('Local backend stopped. Check port', port, 'and the server build.')
    process.exit(1)
  })
  for (let i = 0; i < 100; i++) {
    const config = await fetch(`http://${host}:${port}/api/config`, {
      redirect: 'error',
      signal: AbortSignal.timeout(1000),
    })
      .then(r => r.json())
      .catch(() => null)
    if (config?.origin === publicOrigin && config.creators?.includes(writer)) return
    await delay(100)
  }
  throw new Error('Local instance config unavailable on port ' + port)
}

// Almond deliberately refuses to fetch loopback URLs. Translate just this test's
// mirror requests into signed uploads to separate stores. No arbitrary upstreams.
async function startCopy(port, latency) {
  const upstream = port + 10
  await startBackend(`http://${host}:${port}`, upstream)
  let failOnce = process.argv.includes('--fail-once') && port === copies.at(-1)
  const server = createHttpServer(async (req, res) => {
    const mirror = req.method === 'PUT' && req.url === '/mirror'
    const fail = status => {
      if (res.headersSent || res.destroyed) return res.destroy()
      res.writeHead(status, { 'Access-Control-Allow-Origin': 'http://127.0.0.1:18781' })
      res.end()
    }
    const forward = (path, headers, body) => {
      const upload = request(
        { hostname: host, port: upstream, method: req.method, path, headers },
        response => {
          res.writeHead(response.statusCode, response.headers)
          response.pipe(res)
        }
      )
      upload.on('error', () => fail(502))
      body.pipe(upload)
    }
    if (!mirror) {
      if (!/^\/(upload|mirror|[a-f0-9]{64}(?:\.\w+)?)$/.test(req.url)) return fail(404)
      return forward(req.url, req.headers, req)
    }
    try {
      let json = ''
      for await (const chunk of req) {
        json += chunk
        if (json.length > 2048) return fail(413)
      }
      const source = new URL(JSON.parse(json).url)
      if (
        !req.headers.authorization ||
        source.origin !== origin ||
        !/^\/[a-f0-9]{64}(?:\.\w+)?$/.test(source.pathname)
      )
        return fail(400)
      await delay(latency)
      if (failOnce) {
        failOnce = false
        return fail(503)
      }
      const file = await fetch(origin + source.pathname, { redirect: 'error' })
      if (!file.ok) return fail(502)
      forward(
        '/upload',
        {
          'x-sha-256': source.pathname.slice(1, 65),
          authorization: req.headers.authorization,
          'content-type': file.headers.get('content-type'),
          ...(file.headers.has('content-length')
            ? { 'content-length': file.headers.get('content-length') }
            : {}),
        },
        Readable.fromWeb(file.body)
      )
    } catch {
      fail(502)
    }
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, host, resolve))
}

await startBackend(origin, 18780)
await Promise.all(copies.map((port, i) => startCopy(port, (i + 1) * 2000)))
const copyOrigins = copies.map(port => `http://${host}:${port}`)
const allowed = [origin, ...copyOrigins].join(' ')
process.env.VITE_INSTANCE_BUILD = 'true'
process.env.VITE_LOCAL_UPLOAD_COPIES = copyOrigins.join(',')
const vite = await createServer({
  server: {
    host,
    port: 18781,
    strictPort: true,
    proxy: { '/api/config': origin },
    headers: {
      'Content-Security-Policy': `default-src 'self' blob: data: ${allowed}; connect-src 'self' blob: ${allowed} ${relay} ws://127.0.0.1:18781; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; form-action 'self'; frame-src 'none'`,
    },
  },
})
await vite.listen()
console.log('Open http://127.0.0.1:18781/upload in a fresh private window.')
console.log('Blossom:', allowed)
console.log('Sign in with the temporary key in', join(data, 'writer.txt'))
console.log('Ctrl+C deletes the test instance.')
