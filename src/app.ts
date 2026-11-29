import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { logger } from 'hono/logger'
import path from 'node:path'
import { ErrorPage } from './views/pages'
import { registerMessageRoutes } from './routes/index'
import { registerUploadRoutes } from './routes/upload'

export function createApp() {
  const app = new Hono({ strict: false })

  if (process.env.LOG_LEVEL && process.env.LOG_LEVEL !== 'silent') {
    app.use(logger())
  }
  app.use(serveStatic({ root: path.join(__dirname, '../public') }))
  registerMessageRoutes(app)
  registerUploadRoutes(app)

  app.notFound(context => context.html(ErrorPage({ status: 404, message: 'Not Found' }), 404))
  app.onError((error, context) => {
    console.error(error)
    const stack = process.env.NODE_ENV === 'development' ? error.stack : undefined
    return context.html(ErrorPage({ status: 500, message: 'Internal Server Error', stack }), 500)
  })

  return app
}
