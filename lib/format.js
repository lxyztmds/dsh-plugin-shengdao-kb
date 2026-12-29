/**
 * 圣道知识库工具的输出 schema 与模型可见文本渲染。
 *
 * 约定：`execute` 返回结构化值，`render(args, value)` 把它变成模型读的纯文本，
 * 所有正文都带出处（`SDA圣经注释·卷 章:节`），便于模型引用时标注。
 *
 * @module dsh-plugin-shengdao-kb/format
 */

const SCALAR = (type, required = false, extra = {}) => ({ type, ...(required ? { required: true } : {}), ...extra })

/** kb_verse 输出。 */
export const verseOutputSchema = {
  type: "object",
  additionalProperties: true,
  properties: {},
}

/** kb_chapter 输出。 */
export const chapterOutputSchema = {
  type: "object",
  additionalProperties: true,
  properties: {},
}

/** kb_search 输出。 */
export const searchOutputSchema = {
  type: "object",
  additionalProperties: true,
  properties: {},
}

/** kb_books 输出。 */
export const booksOutputSchema = {
  type: "object",
  additionalProperties: true,
  properties: {},
}

/** kb_docs 输出。 */
export const docsOutputSchema = {
  type: "object",
  additionalProperties: true,
  properties: {},
}

/** kb_doc 输出。 */
export const docOutputSchema = {
  type: "object",
  additionalProperties: true,
  properties: {},
}

/** kb_stats 输出。 */
export const statsOutputSchema = {
  type: "object",
  additionalProperties: true,
  properties: {},
}

const LIMIT_NOTE = '\n…（内容过长已截断；缩小范围、分批查询，或调大插件配置 maxOutputChars）'

/** 建立带预算的渲染器集合。 */
export function makeRenders(settings) {
  const budget = Number.isFinite(settings.maxOutputChars) ? settings.maxOutputChars : 30_000

  // 宿主契约（以 dsh-plugin-deepseek-search 的实现为准）：
  //   render(args, value) 必须返回**内容块数组** [{ type: 'text', text }]。
  //   返回裸字符串或 {text,truncated} 都会报 "content.some is not a function"。
  const clipText = (text) => (text.length <= budget ? text : text.slice(0, budget) + LIMIT_NOTE)
  const emit = (text) => [{ type: 'text', text: clipText(text) }]

  return {
    verse(_args, v) {
      const out = [`${v.book} ${v.ch}:${v.v}`, '', '【和合本】', v.text, '']
      if (v.commentary.length > 0) {
        out.push(`【SDA圣经注释】共 ${v.commentary.length} 条：`)
        v.commentary.forEach((e, i) => {
          out.push('', `(${i + 1}) ${e.lemma ? `${e.lemma}。` : ''}${e.body}`)
        })
      } else {
        out.push('【SDA圣经注释】本节无注释。')
      }
      if (v.xrefs.length > 0) {
        out.push('', '【交叉引用】' + v.xrefs.map((x) => x.raw).join('；'))
      }
      if (v.workRefs.length > 0) {
        out.push('【所引著作】' + v.workRefs
          .map((w) => `${w.raw}${w.title ? `=${w.title}` : ''}${w.chapterRef ? ` ${w.chapterRef}` : ''}`)
          .join('；'))
      }
      if (v.citedTitles.length > 0) {
        out.push('【行文引证书名】' + v.citedTitles.map((t) => `《${t}》`).join('；'))
      }
      if (v.pageRefs.length > 0) {
        out.push('【原书页码】' + v.pageRefs.join('、'))
      }
      out.push('', `出处：${v.citation}`)
      return emit(out.join('\n'))
    },

    chapter(_args, c) {
      const out = [`${c.book} 第 ${c.ch} 章（${c.verseCount} 节，${c.commentaryVerseCount} 节有注释）`, '']
      for (const v of c.verses) {
        out.push(`**${v.v}** ${v.text}`)
        for (const e of v.commentary) out.push(`    > ${e.lemma ? `${e.lemma}。` : ''}${e.body}`)
        out.push('')
      }
      if (c.nav?.prev) out.push(`（上一章 ${c.nav.prev.book} ${c.nav.prev.ch}）`)
      if (c.nav?.next) out.push(`（下一章 ${c.nav.next.book} ${c.nav.next.ch}）`)
      out.push(`出处：SDA圣经注释·${c.book} 第 ${c.ch} 章`)
      return emit(out.join('\n'))
    },

    search(_args, r) {
      const scopeLabel = { all: '全部', bible: '经文', commentary: '注释', docs: '文档' }[r.scope] ?? r.scope
      const c = r.counts ?? {}
      const out = []
      if (r.refKind === 'verse') {
        out.push(`「${r.query}」识别为经节引用，直接命中该节：`)
      } else if (r.refKind === 'chapter') {
        out.push(`「${r.query}」识别为章级引用：${r.ref.book} 第 ${r.ref.ch} 章（用 kb_chapter 读整章）。`)
      } else {
        out.push(`检索「${r.query}」范围=${scopeLabel}  共 ${r.total} 条命中`
          + `（经文 ${c.bible ?? 0} / 注释 ${c.commentary ?? 0} / 文档 ${c.docs ?? 0}），本页 ${r.hits.length} 条：`)
      }
      r.hits.forEach((h, i) => {
        if (h.type === 'doc') {
          out.push('', `[${i + 1}] 文档《${h.title}》${h.heading ? `·${h.heading}` : ''}`, `    ${h.snippet}`)
        } else if (h.type === 'commentary') {
          out.push('', `[${i + 1}] 注释 · ${h.index}${h.lemma ? `「${h.lemma}」` : ''}`, `    ${h.snippet}`)
        } else {
          out.push('', `[${i + 1}] 经文 · ${h.index}${h.commentaryCount ? `（${h.commentaryCount} 条注释）` : ''}`, `    ${h.text ?? h.snippet}`)
        }
      })
      if (r.hits.length === 0) out.push('', '未命中任何条目。换更短的词（2 字比 4 字更容易命中），或换 scope 再试。')
      if (r.warnings?.length) out.push('', ...r.warnings.map((w) => `⚠ ${w}`))
      if (r.hint) out.push('', r.hint)
      return emit(out.join('\n'))
    },

    books(_args, r) {
      const out = [`共 ${r.books.length} 卷（卷名需原样传给其它工具）：`]
      for (const t of ['旧约', '新约']) {
        const sub = r.books.filter((b) => b.testament === t)
        out.push('', `【${t}】${sub.length} 卷`)
        for (const b of sub) {
          out.push(`  ${b.name.padEnd(8, '　')} ${String(b.chapterCount).padStart(3)} 章 / ${String(b.verseCount).padStart(5)} 节 / ${b.commentaryCount} 节有注释`)
        }
      }
      return emit(out.join('\n'))
    },

    docs(_args, r) {
      const out = [`共 ${r.total} 篇文档，返回 ${r.docs.length} 篇：`]
      for (const d of r.docs) out.push(`  [${d.docId}] ${d.corpus} · ${d.title}（${d.chars} 字）`)
      out.push('', '用 kb_doc 传 docId 读取全文。')
      return emit(out.join('\n'))
    },

    doc(_args, r) {
      const out = [`《${r.doc.title}》（${r.doc.corpus}，${r.doc.chars} 字）`, '']
      for (const s of r.sections) {
        if (s.heading) out.push(`## ${s.heading}`)
        out.push(s.body, '')
      }
      return emit(out.join('\n'))
    },

    stats(_args, s) {
      if (s.mainAvailable === false) {
        const text = [
          '圣道知识库状态：仅文档层可用（未加载主库 corpus.sqlite）',
          `  文档层 ${s.docs} 篇（${s.sections} 个分节）`,
          `  文档库：${s.docsDbPath ?? '(未打开)'}`,
          '  经文 / 注释 / 交叉引用：不可用',
          '',
          s.warning ?? '未找到主库 corpus.sqlite。',
          '',
          '启用经文和注释：把 corpus.sqlite 放到本机，并在 DSH profile 的 shengdao-kb.dbPath 配置绝对路径，或设置环境变量 SHENGDAO_KB_DB。',
        ].join('\n')
        return emit(text)
      }
      const text = [
        '圣道知识库规模：',
        `  66 卷 / ${s.chapters} 章 / ${s.verses} 节（和合本经文）`,
        `  注释条目 ${s.commentaryEntries} 条；交叉引用 ${s.xrefs} 条；著作引用 ${s.workRefs} 条；行文引证书名 ${s.citedTitles} 条`,
        `  文档层 ${s.docs} 篇（${s.sections} 个分节）`,
        `  数据库：${s.dbPath ?? '(未打开)'}`,
        ...(s.docsDbPath ? [`  文档库：${s.docsDbPath}`] : []),
      ].join('\n')
      return emit(text)
    },
  }
}
