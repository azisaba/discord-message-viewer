import { createAdaptorServer } from '@hono/node-server'
import { createApp } from './app'
import { query } from './sql'

async function main() {
  await query('SELECT 1')
  const address = process.env.PORT || '3000'
  const app = createApp()
  const server = createAdaptorServer({ fetch: app.fetch, overrideGlobalObjects: false })

  server.on('error', error => {
    console.error(error)
    process.exit(1)
  })
  server.on('listening', () => {
    const bound = server.address()
    console.info(`Listening on ${typeof bound === 'string' ? bound : bound?.port}`)
  })

  if (/^\d+$/.test(address)) {
    server.listen(Number(address), '0.0.0.0')
  } else {
    server.listen(address)
  }
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
