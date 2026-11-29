import type { Child } from 'hono/jsx'
import { raw } from 'hono/html'
import sanitizeHtml from 'sanitize-html'

export type ChannelTable = { name: string, channels: { id: string, name: string }[] }

function Layout({ title, children }: { title: string, children: Child }) {
  return <>
    {raw('<!doctype html>')}
    <html lang="ja">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title} | discord-message-viewer</title>
        <link rel="stylesheet" href="/stylesheets/style.css" />
      </head>
      <body>
        <main>{children}</main>
      </body>
    </html>
  </>
}

export function ChannelList({ tables }: { tables: ChannelTable[] }) {
  const visibleTables = tables.filter(table => table.channels.length > 0)
  return <Layout title="チャンネル一覧">
    <h1>チャンネル一覧</h1>
    {visibleTables.length === 0 && <p>表示できるチャンネルがありません。</p>}
    <div class="channel-grid">
      {visibleTables.map(table => <section class="panel">
        <h2>{table.name}</h2>
        <ul>{table.channels.map(channel => <li>
          <a href={`/messages/${encodeURIComponent(table.name)}/${encodeURIComponent(channel.id)}`}># {channel.name}</a>
        </li>)}</ul>
      </section>)}
    </div>
  </Layout>
}

function Pagination({ page, maxPage }: { page: number, maxPage: number }) {
  if (maxPage === 0) return null
  return <nav class="pagination" aria-label="ページ移動">
    {page > 0 && <><a href="?page=0">最初</a><a href={`?page=${page - 1}`}>前へ</a></>}
    <span aria-current="page">{page + 1} / {maxPage + 1}</span>
    {page < maxPage && <><a href={`?page=${page + 1}`}>次へ</a><a href={`?page=${maxPage}`}>最後</a></>}
  </nav>
}

const messageMarkup = {
  allowedTags: ['a', 'b', 'i', 'u', 's', 'span', 'div', 'img'],
  allowedAttributes: { a: ['href'], img: ['src', 'alt'], span: ['title'], '*': ['class'] },
  allowedClasses: { span: ['mention', 'code'], div: ['code'] },
  allowedSchemes: ['http', 'https'],
  allowedSchemesByTag: { img: ['http', 'https', 'data'] },
  allowProtocolRelative: false,
}

export function MessagePage({ messages, page, maxPage }: { messages: Message[], page: number, maxPage: number }) {
  const channel = messages[0]
  return <Layout title={channel.channel_name}>
    <header>
      <a href="/messages/list">← チャンネル一覧</a>
      <h1># {channel.channel_name}</h1>
      <p class="details">{channel.guild_name} <code>{channel.guild_id}</code> / チャンネル ID <code>{channel.channel_id}</code></p>
    </header>
    <Pagination page={page} maxPage={maxPage} />
    <section class="panel" aria-label="メッセージ">
      {messages.map(message => <article class="message">
        <div class="message-header">
          <strong title={`${message.author_name}#${message.author_discriminator}`}>{message.author_name}</strong>
          {message.author_is_bot === '1' && <span class="bot">BOT</span>}
          <time>{new Date(message.created_timestamp).toLocaleString()}</time>
        </div>
        <div class="message-content">{raw(sanitizeHtml(message.content, messageMarkup))}</div>
      </article>)}
    </section>
    <Pagination page={page} maxPage={maxPage} />
  </Layout>
}

export function ErrorPage({ status, message, stack }: { status: number, message: string, stack?: string }) {
  return <Layout title={`${status} ${message}`}>
    <h1>{status} {message}</h1>
    <p><a href="/messages/list">チャンネル一覧に戻る</a></p>
    {stack && <pre>{stack}</pre>}
  </Layout>
}
