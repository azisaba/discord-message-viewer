import type { Hono, MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { query } from '../sql'
import { generateHexToken } from '../util'

export function registerUploadRoutes(app: Hono) {
  const uploadSecret = process.env.UPLOAD_SECRET
  const uploadForceSecure = process.env.UPLOAD_FORCE_SECURE_URL === 'true'
  const uploadMaxBytes = Number(process.env.UPLOAD_MAX_BYTES ?? 64 * 1024 * 1024)
  if (!Number.isSafeInteger(uploadMaxBytes) || uploadMaxBytes <= 0) {
    throw new Error('UPLOAD_MAX_BYTES must be a positive integer')
  }

  const authorize: MiddlewareHandler = async (context, next) => {
    if (!uploadSecret || uploadSecret.length < 50 || uploadSecret !== context.req.header('Authorization')) {
      return context.json({ error: 'unauthorized' }, 401)
    }
    await next()
  }

  const limitBody = bodyLimit({
    maxSize: Math.min(Number.MAX_SAFE_INTEGER, uploadMaxBytes + 64 * 1024),
    onError: context => context.json({ error: 'file_too_large' }, 413),
  })

  app.post('/attachments/upload', authorize, limitBody, async context => {
    const host = context.req.header('Host')
    if (!host) {
      return context.json({ error: 'Host header is required' }, 400)
    }
    if (!/^multipart\/form-data\s*;/i.test(context.req.header('Content-Type') ?? '')) {
      return context.json({ error: 'invalid_request' }, 400)
    }

    let form: FormData
    try {
      form = await context.req.formData()
    } catch {
      return context.json({ error: 'invalid_request' }, 400)
    }

    const files = [...form.entries()].filter(entry => entry[1] instanceof File)
    const file = form.get('file')
    if (files.length !== 1 || !(file instanceof File) || !file.name) {
      return context.json({ error: 'invalid_request' }, 400)
    }
    if (file.size > uploadMaxBytes) {
      return context.json({ error: 'file_too_large' }, 413)
    }

    try {
      const protocol = uploadForceSecure ? 'https:' : new URL(context.req.url).protocol
      const attachmentId = `u${await generateHexToken(35)}`
      await query('INSERT INTO \`attachments\` (\`attachment_id\`, \`url\`, \`data\`) VALUES (?, ?, ?)', attachmentId, file.name, Buffer.from(await file.arrayBuffer()))
      return context.json({
        message: 'ok',
        data: {
          attachment_id: attachmentId,
          filename: file.name,
          url: `${protocol}//${host}/attachments/${attachmentId}/${encodeURIComponent(file.name)}`,
        },
      })
    } catch (error) {
      console.error(error)
      return context.json({ error: 'unknown' }, 500)
    }
  })
}
