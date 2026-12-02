import { Meilisearch } from "meilisearch"
import { eq } from "drizzle-orm"
import { entries } from "@driftlog/db"
import type { EntryType } from "@driftlog/schema"
import { env } from "../env"
import { db } from "./db"

export const meili = new Meilisearch({ host: env.MEILI_URL, apiKey: env.MEILI_KEY })
type Doc = {
  id: number
  type: EntryType
  slug: string
  title: string
  tags: string[]
  excerpt: string
  text: string
  publishedAt: number
}
const index = meili.index<Doc>("entries")

export async function setupSearch() {
  await meili
    .createIndex("entries", { primaryKey: "id" })
    .waitTask()
    .catch(() => {})
  await index.updateSettings({
    searchableAttributes: ["title", "tags", "excerpt", "text"],
    filterableAttributes: ["type"],
    sortableAttributes: ["publishedAt"],
  })
}

/** 同步一篇到搜索，未发布的删掉 */
export async function syncSearch(id: number) {
  const [e] = await db.select().from(entries).where(eq(entries.id, id))
  if (!e?.published) {
    await index.deleteDocument(id)
    return
  }
  await index.addDocuments([
    {
      id: e.id,
      type: e.type,
      slug: e.slug,
      title: e.title,
      tags: e.tags,
      excerpt: e.excerpt,
      text: e.html
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .slice(0, 20000),
      publishedAt: e.publishedAt?.getTime() ?? 0,
    },
  ])
}

export async function search(q: string, limit = 10) {
  const r = await index.search(q, {
    limit,
    attributesToRetrieve: ["id", "type", "slug", "title"],
    attributesToCrop: ["text"],
    cropLength: 40,
    attributesToHighlight: ["title", "text"],
    // 控制字符占位，highlight() 转义后换成 <mark>
    highlightPreTag: "\u0001",
    highlightPostTag: "\u0002",
  })
  return r.hits.map((h) => ({
    id: h.id,
    type: h.type,
    slug: h.slug,
    title: highlight(h._formatted?.title ?? h.title),
    snippet: highlight(h._formatted?.text ?? ""),
  }))
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
export const highlight = (s: string) =>
  escapeHtml(s).replaceAll("\u0001", "<mark>").replaceAll("\u0002", "</mark>")
