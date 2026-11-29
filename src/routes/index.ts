import { promisify } from 'node:util'
import { gunzip as gunzipCallback } from 'node:zlib'
import type { Hono } from 'hono'
import { ChannelList, MessagePage, type ChannelTable } from '../views/pages'
import { fetchAttachmentData, query, queryAttachment, queryAttachmentsByMessageIds } from '../sql'
import { processMessage, processAttachments, getContentTypeFromExtension } from '../util'
import {
  filterIllegalCharsForFile,
  getAttachmentData,
  getAttachmentMetadata, loadMessageJson,
  putAttachmentData, putMessageId,
  putAttachmentMetadata,
} from '../data'

const debug = require('debug')('discord-message-viewer:routes')

const gunzip = promisify(gunzipCallback)
const { decode: unBzip2 } = require('seek-bzip') as { decode(input: Buffer): Buffer }

export const MESSAGES_PER_PAGE = 250

const getChannels = async (tableNames: Array<string>) => {
  const promises = []
  const tables = new Array<ChannelTable>()
  for (const table of tableNames) {
    const promise = query('SELECT DISTINCT `channel_name`, `channel_id` FROM `' + table + '`').catch(() => ({results:[]})).then(data => {
      const channels: { [channelId: string]: string } = {}
      data.results.forEach((e: { channel_name: string, channel_id: string }) => {
        channels[e.channel_id] = e.channel_name
      })
      tables.push({ name: table, channels: Object.keys(channels).map((id) => ({ id, name: channels[id] })) })
    })
    promises.push(promise)
  }
  await Promise.all(promises)
  return tables
}

export function registerMessageRoutes(app: Hono) {
  app.get('/messages/list', async context => {
    return query('SELECT table_name AS table_name FROM information_schema.tables WHERE table_schema = ?', String(process.env.DB_NAME)).then(async data => {
      const tables = await getChannels(data.results.map((e: { table_name: string }) => e.table_name))
      tables.sort((a, b) => a.name.localeCompare(b.name))
      return context.html(ChannelList({ tables }))
    }).catch(e => {
      console.error(e)
      return context.json({ error: 'something_went_wrong' }, 500)
    })
  })

  app.get('/messages/:table/:channel_id', async context => {
    const { table, channel_id: channelId } = context.req.param()
    if (!/^[a-zA-Z\d_-]+$/.test(table)) {
      return context.json({ error: "invalid table name" }, 400)
    }
    if (!/^\d+$/.test(channelId)) {
      return context.json({ error: "invalid channel id" }, 400)
    }
    const page = Math.max(0, parseInt(context.req.query('page') ?? '0', 10) || 0)
    const maxEntries = await query(`SELECT COUNT(*) FROM \`${table}\` WHERE channel_id = ?`, channelId)
        .then(data => data.results[0]['COUNT(*)'])
        .catch(e => {
          console.error(e)
          return -1
        })
    if (maxEntries <= 0) {
      return context.json({ error: 'not_found' }, 404)
    }
    const maxPage = Math.ceil(maxEntries / MESSAGES_PER_PAGE) - 1
    return query(`SELECT * FROM \`${table}\` WHERE channel_id = ? ORDER BY created_timestamp ASC LIMIT ?, ?`, channelId, page * MESSAGES_PER_PAGE, MESSAGES_PER_PAGE).then(async data => {
      const messages = data.results as Array<Message>
      if (messages.length === 0) {
        return context.json({ error: 'not_found' }, 404)
      }
      const messagesToFetchAttachments = new Array<string>()
      const cachedMessageAttachments = await loadMessageJson(channelId)
      for (const msg of messages) {
        msg.attachments = []
        const attachmentIds = cachedMessageAttachments[msg.message_id]
        if (attachmentIds === null || typeof attachmentIds === 'undefined') {
          messagesToFetchAttachments.push(msg.message_id)
          continue
        }
        if (attachmentIds.length === 0) {
          continue
        }
        for (const attachmentId of attachmentIds) {
          const attachment = await getAttachmentMetadata(attachmentId)
          if (attachment) {
            msg.attachments.push(attachment)
          }
        }
      }
      if (messagesToFetchAttachments.length > 0) {
        const attachments = await queryAttachmentsByMessageIds(messagesToFetchAttachments)
        // ^ does not include attachment data, only metadata is present
        for (const e of messages) {
          if (!messagesToFetchAttachments.includes(e.message_id)) continue
          e.attachments = attachments.filter((attachment) => attachment.message_id === e.message_id)
          for (const attachment of e.attachments) {
            const cached = await getAttachmentMetadata(attachment.attachment_id)
            if (cached == null) {
              await putAttachmentMetadata(attachment.attachment_id, attachment)
            }
          }
          await putMessageId(channelId, e.message_id, e.attachments.map((attachment) => attachment.attachment_id))
        }
      }
      messages.forEach((e) => e.content = processMessage(e.content, messages))
      messages.forEach((e) => e.content += processAttachments(e.attachments!))
      messages.forEach((e) => e.content = e.content.replace(/^\n?(.*)\n?$/, "$1"))
      return context.html(MessagePage({ messages, page, maxPage }))
    }).catch(e => {
      console.error(e)
      return context.json({ error: 'not_found' }, 404)
    })
  })

  app.get('/attachments/:attachment_id/:filename?', async context => {
    const doDecompress = context.req.query('decompress') === 'true'
    const { attachment_id: attachmentId, filename } = context.req.param()
    try {
      const paramFilename = filterIllegalCharsForFile(filename ?? '')
      let attachment = await getAttachmentMetadata(attachmentId)
      if (!attachment) {
        attachment = await queryAttachment(attachmentId, true)
        if (attachment) {
          await putAttachmentMetadata(attachmentId, attachment)
        }
      }
      if (!attachment) {
        debug('No metadata for attachment %s', attachmentId)
        return context.json({ error: 'not_found' }, 404)
      }

      const storedFilename = filterIllegalCharsForFile(attachment.filename)
      const prefixedFilename = `${attachment.message_id}-${attachmentId}-${paramFilename}`
      const matchesLegacyFilename = filename !== undefined && storedFilename === prefixedFilename
      if (storedFilename !== paramFilename && !matchesLegacyFilename) {
        debug('Filename mismatch for attachment %s', attachmentId)
        return context.json({ error: 'not_found' }, 404)
      }

      const writeBody = async (body: Buffer, actuallyDecompressData: boolean = true) => {
        // decompress data if necessary
        let newBody = body
        let newFilename = attachment!.filename
        if (doDecompress) {
          if (newFilename.endsWith('.bz2')) {
            if (actuallyDecompressData) {
              newBody = unBzip2(newBody)
            }
            newFilename = newFilename.substring(0, newFilename.length - 4)
          }
          if (newFilename.endsWith('.gz')) {
            if (actuallyDecompressData) {
              newBody = await gunzip(newBody)
            }
            newFilename = newFilename.substring(0, newFilename.length - 3)
          }
          if (actuallyDecompressData) {
            await putAttachmentData(attachment!.attachment_id + '.__decompressed__', newBody)
              .then(() => debug(`Cached decompressed attachment data for ${attachment!.attachment_id}`))
          }
        }

        // actually write the response
        const disposition = `inline; filename="${filterIllegalCharsForFile(newFilename)}"; filename*=UTF-8''${encodeURIComponent(newFilename).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16))}`
        return new Response(new Uint8Array(newBody), {
          headers: {
            'Content-Disposition': disposition,
            'Content-Type': getContentTypeFromExtension(newFilename),
            'Content-Length': String(newBody.length),
          },
        })
      }

      const decompressedCached = doDecompress ? await getAttachmentData(attachmentId + '.__decompressed__') : null
      if (decompressedCached) {
        // cached decompressed data
        return await writeBody(decompressedCached, false)
      }

      // try to get cached data
      const cached = await getAttachmentData(attachment.attachment_id)
      if (cached) {
        // cached
        return await writeBody(cached)
      }
      debug('Cache miss for attachment %s', attachmentId)
      const data = /^https?:\/\//i.test(attachment.url)
        ? await fetch(attachment.url).then(async response => response.ok ? Buffer.from(await response.arrayBuffer()) : null)
        : await fetchAttachmentData(attachmentId)
      if (data) {
        // cached
        await putAttachmentData(attachment.attachment_id, data).then(() => debug(`Cached attachment data for ${attachment!.attachment_id}`))
        return await writeBody(data)
      } else {
        debug('No data available for attachment %s', attachmentId)
        return context.json({ error: 'not_found' }, 404)
      }
    } catch (e) {
      console.error(e)
      return context.json({ error: 'unknown' }, 500)
    }
  })
}
