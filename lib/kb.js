/**
 * 圣道知识库的查询层（纯逻辑，零 DSH 依赖）。
 *
 * 直接读 kb/data/corpus.sqlite，逻辑与 kb/serve.py 保持一致：
 * 中文检索走「单字分词 + FTS5 短语查询」（trigram 无法匹配 2 字查询）。
 *
 * @module dsh-plugin-shengdao-kb/kb
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.dirname(HERE)

const CJK = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3005-\u3007]/u

/** 默认数据库相对插件的候选位置（按顺序尝试）。 */
/** 随插件发布的文档层库（由 scripts/build-docs.mjs 生成）。 */
const BUNDLED_DOCS_DB = path.join(PLUGIN_ROOT, 'data', 'docs.sqlite')

const DB_CANDIDATES = [
  path.join(PLUGIN_ROOT, 'data', 'corpus.sqlite'),
  path.join(PLUGIN_ROOT, '..', 'data', 'corpus.sqlite'),
  path.join(PLUGIN_ROOT, '..', '..', 'data', 'corpus.sqlite'),
  path.join(PLUGIN_ROOT, '..', '..', 'shengdao-kb', 'kb', 'data', 'corpus.sqlite'),
  path.join(PLUGIN_ROOT, '..', '..', '圣经注释', 'kb', 'data', 'corpus.sqlite'),
]

/** 某个环境下的自动查找位置；把 DSH_HOME 下的共享知识库也纳入。 */
export function dbCandidates(env = process.env) {
  const list = [...DB_CANDIDATES]
  if (env.DSH_HOME) {
    list.push(path.join(env.DSH_HOME, 'shengdao-kb', 'kb', 'data', 'corpus.sqlite'))
  }
  return [...new Set(list)]
}

/** 主库（经文 + 注释）缺失。文档层可以独立工作，因此单独识别这个错误。 */
export class MainDatabaseMissingError extends Error {
  constructor({ explicit = false, dbPath = '', searched = [] } = {}) {
    const reason = explicit
      ? `配置的主库路径不存在：${dbPath}（显式配置时不会回退到自动查找）。`
      : (searched.length > 0
          ? `已尝试的自动查找位置：${searched.join(' | ')}。`
          : '已检查自动查找位置，没有找到。')
    super(
      `找不到知识库数据库 corpus.sqlite（主库，含经文与注释；不随公开仓库发布）。${reason}`
      + '随插件安装的文档库不受影响：kb_docs、kb_doc 和 kb_search(scope="docs") 仍可使用。'
      + '要启用经文和注释，请把 corpus.sqlite 放到本机，并在 DSH profile 的 shengdao-kb.dbPath'
      + ' 配置绝对路径，或设置环境变量 SHENGDAO_KB_DB。',
    )
    this.name = 'MainDatabaseMissingError'
    this.code = 'SHENGDAO_KB_MAIN_MISSING'
    this.searched = searched
  }
}

const BOOKS = [
  '创世记', '出埃及记', '利未记', '民数记', '申命记', '约书亚记', '士师记', '路得记',
  '撒母耳记上', '撒母耳记下', '列王纪上', '列王纪下', '历代志上', '历代志下',
  '以斯拉记', '尼希米记', '以斯帖记', '约伯记', '诗篇', '箴言', '传道书', '雅歌',
  '以赛亚书', '耶利米书', '耶利米哀歌', '以西结书', '但以理书', '何西阿书', '约珥书',
  '阿摩司书', '俄巴底亚书', '约拿书', '弥迦书', '那鸿书', '哈巴谷书', '西番雅书',
  '哈该书', '撒迦利亚书', '玛拉基书',
  '马太福音', '马可福音', '路加福音', '约翰福音', '使徒行传', '罗马书',
  '哥林多前书', '哥林多后书', '加拉太书', '以弗所书', '腓立比书', '歌罗西书',
  '帖撒罗尼迦前书', '帖撒罗尼迦后书', '提摩太前书', '提摩太后书', '提多书',
  '腓利门书', '希伯来书', '雅各书', '彼得前书', '彼得后书', '约翰一书',
  '约翰二书', '约翰三书', '犹大书', '启示录',
]

/** 书简称（最长前缀优先）。 */
const ABBR = {
  创: '创世记', 出: '出埃及记', 利: '利未记', 民: '民数记', 申: '申命记',
  书: '约书亚记', 士: '士师记', 得: '路得记', 拉: '以斯拉记', 尼: '尼希米记',
  斯: '以斯帖记', 伯: '约伯记', 诗: '诗篇', 箴: '箴言', 传: '传道书', 歌: '雅歌',
  赛: '以赛亚书', 耶: '耶利米书', 哀: '耶利米哀歌', 结: '以西结书', 但: '但以理书',
  何: '何西阿书', 珥: '约珥书', 摩: '阿摩司书', 俄: '俄巴底亚书', 拿: '约拿书',
  弥: '弥迦书', 鸿: '那鸿书', 哈: '哈巴谷书', 番: '西番雅书', 该: '哈该书',
  亚: '撒迦利亚书', 玛: '玛拉基书',
  太: '马太福音', 可: '马可福音', 路: '路加福音', 约: '约翰福音', 徒: '使徒行传',
  罗: '罗马书', 加: '加拉太书', 弗: '以弗所书', 腓: '腓立比书', 西: '歌罗西书',
  多: '提多书', 门: '腓利门书', 来: '希伯来书', 雅: '雅各书', 犹: '犹大书', 启: '启示录',
  撒上: '撒母耳记上', 撒下: '撒母耳记下', 王上: '列王纪上', 王下: '列王纪下',
  代上: '历代志上', 代下: '历代志下', 林前: '哥林多前书', 林后: '哥林多后书',
  帖前: '帖撒罗尼迦前书', 帖后: '帖撒罗尼迦后书', 提前: '提摩太前书', 提后: '提摩太后书',
  彼前: '彼得前书', 彼后: '彼得后书', 约壹: '约翰一书', 约贰: '约翰二书', 约叁: '约翰三书',
}
const ABBR_KEYS = Object.keys(ABBR).sort((a, b) => b.length - a.length)

/** 中文单字分词：CJK 字符两侧加空格，使 FTS5(unicode61) 每字一个 token。 */
export function mkFts(text) {
  if (!text) return ''
  let out = ''
  for (const ch of text) out += CJK.test(ch) ? ` ${ch} ` : ch
  return out
}

/** 把用户查询转成 FTS5 短语查询。 */
export function mkQuery(q) {
  if (!q) return ''
  const clean = String(q).replace(/"/g, ' ').trim()
  if (!clean) return ''
  const body = mkFts(clean).replace(/\s+/g, ' ').trim()
  if (!body) return ''
  return `"${body}"`
}

/** 词条分隔符：空白、逗号、顿号、分号、竖线。 */
const TERM_SPLIT = /[\s,，、;；|]+/u

/** 词条里必须含字母或数字；纯标点会让 FTS5 短语退化成空 token。 */
const hasWordChar = (t) => /[\p{L}\p{N}]/u.test(t)

/**
 * 把查询拆成词条。多个词按 AND 组合，而不是把空格并进同一个短语
 * （旧行为下「安息日 安息」只匹配正文里连写成「安息日安息」的地方）。
 *
 * @param q - 用户输入。
 * @returns 词条数组（已去掉纯标点项）。
 */
export function splitTerms(q) {
  return String(q ?? '')
    .replace(/["“”]/g, ' ')
    .split(TERM_SPLIT)
    .map((t) => t.trim())
    .filter((t) => t && hasWordChar(t))
}

/**
 * 生成 FTS5 查询表达式：单词保持短语语义（等价子串），多词之间用 AND。
 *
 * @param terms - 词条数组或原始字符串。
 * @returns FTS5 MATCH 表达式；没有有效词条时返回空串。
 */
export function mkQueryTerms(terms) {
  const list = (Array.isArray(terms) ? terms : splitTerms(terms))
    .map((t) => mkFts(t).replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  if (list.length === 0) return ''
  if (list.length === 1) return `"${list[0]}"`
  return list.map((t) => `"${t}"`).join(' AND ')
}

/** 在原文里截取含命中词的片段（纯文本，不加 HTML 标记）。 */
export function snippet(text, needle, pad = 44) {
  const src = text || ''
  const q = (needle || '').trim()
  if (q) {
    const i = src.indexOf(q)
    if (i >= 0) {
      const a = Math.max(0, i - pad)
      const b = Math.min(src.length, i + q.length + pad)
      return (a > 0 ? '…' : '') + src.slice(a, b).replace(/\s+/g, ' ') + (b < src.length ? '…' : '')
    }
  }
  const head = src.slice(0, pad * 2).replace(/\s+/g, ' ')
  return head + (src.length > pad * 2 ? '…' : '')
}

/** 解析「诗139:13」「诗篇139」这类经节引用。 */
export function parseRef(q) {
  if (!q) return null
  const m = /^\s*([\u4E00-\u9FFF]{1,6})\s*(\d{1,3})?\s*(?:[:：]\s*(\d{1,3}))?\s*$/u.exec(q)
  if (!m) return null
  let [, tok, ch, v] = m
  if (!ch && !v) return null
  let book = BOOKS.includes(tok) ? tok : null
  if (!book) {
    const key = ABBR_KEYS.find((k) => tok === k)
    if (key) book = ABBR[key]
  }
  if (!book) {
    // 「诗篇139」：书名后直接跟数字
    for (const k of ABBR_KEYS) {
      if (tok.startsWith(k) && /^\d+$/.test(tok.slice(k.length))) {
        book = ABBR[k]
        ch = tok.slice(k.length)
        break
      }
    }
    if (!book) {
      for (const b of BOOKS) {
        if (tok.startsWith(b) && /^\d+$/.test(tok.slice(b.length))) {
          book = b
          ch = tok.slice(b.length)
          break
        }
      }
    }
  }
  if (!book) return null
  const chn = ch ? Number.parseInt(ch, 10) : null
  const vn = v ? Number.parseInt(v, 10) : null
  if (!chn || chn < 1) return null
  return { book, ch: chn, v: vn ?? null }
}

/**
 * 解析数据库路径。
 *
 * 显式配置是**严格**的：给了 dbPath 就必须存在，绝不静默回退到自动查找
 * （否则配置写错时看起来像生效了）。未配置时才按 环境变量 > 约定位置 查找。
 *
 * @param explicit - 配置里的 dbPath。
 * @param env - 环境变量来源（默认 process.env）。
 * @param candidates - 自动查找位置（默认按当前环境生成）。
 * @returns 可用的主库绝对路径，或 null。
 */
export function resolveDbPath(explicit, env = process.env, candidates = null) {
  if (explicit) {
    return fs.existsSync(explicit) ? explicit : null
  }
  const fromEnv = env.SHENGDAO_KB_DB
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv
  for (const p of (candidates ?? dbCandidates(env))) {
    const abs = path.resolve(p)
    if (fs.existsSync(abs)) return abs
  }
  return null
}

/**
 * 创建知识库句柄。
 *
 * @param options - `{ dbPath? }`。测试可额外传入 `env` / `mainCandidates` / `docsPath`，
 *   用来隔离环境；生产调用不需要它们。
 * @returns 查询方法集合。主库缺失时文档层仍可用；经文、注释方法会给出可操作的错误。
 */
export function createKb(options = {}) {
  let dbPath = null
  let db = null
  let mainLoaded = false
  let opening = null
  // 文档层实际读取的 schema：主库挂载了自带 docs.sqlite 时为 'docsdb'，否则为主库自身。
  let docsDb = 'main'

  const env = options.env ?? process.env
  const candidates = options.mainCandidates ?? null
  const docsPath = options.docsPath ?? BUNDLED_DOCS_DB
  const mainCandidates = () => candidates ?? dbCandidates(env)
  const searchedMainPaths = () => [...new Set(
    (options.dbPath
      ? [options.dbPath]
      : [env.SHENGDAO_KB_DB, ...mainCandidates()]).filter(Boolean).map((p) => path.resolve(p)),
  )]

  const openMain = async () => {
    const target = resolveDbPath(options.dbPath || undefined, env, mainCandidates())
    if (!target) {
      throw new MainDatabaseMissingError({
        explicit: Boolean(options.dbPath),
        dbPath: options.dbPath || '',
        searched: searchedMainPaths(),
      })
    }
    const { DatabaseSync } = await import('node:sqlite')
    const next = new DatabaseSync(target, { readOnly: true })
    let nextDocsDb = 'main'
    // 文档层随插件走：data/docs.sqlite 存在就挂载，检索/阅读都走它。
    if (fs.existsSync(docsPath)) {
      try {
        next.exec(`ATTACH DATABASE '${docsPath.replace(/'/g, "''")}' AS docsdb`)
        nextDocsDb = 'docsdb'
      } catch { /* 挂载失败就退回主库自带的文档表 */ }
    }
    if (db) { try { db.close() } catch { /* ignore */ } }
    db = next
    dbPath = target
    mainLoaded = true
    docsDb = nextDocsDb
    return db
  }

  const openDocs = async () => {
    if (fs.existsSync(docsPath)) {
      const { DatabaseSync } = await import('node:sqlite')
      if (db) { try { db.close() } catch { /* ignore */ } }
      db = new DatabaseSync(docsPath, { readOnly: true })
      dbPath = null
      mainLoaded = false
      docsDb = 'main'
      return db
    }
    // 自带文档库缺失时，若主库存在则读主库里的文档表。
    try {
      return await openMain()
    } catch (e) {
      if (e instanceof MainDatabaseMissingError) {
        throw new Error('随插件安装的文档库 data/docs.sqlite 不存在，且也没有找到主库 corpus.sqlite；请重新安装插件。')
      }
      throw e
    }
  }

  /** 同一时刻只允许一个连接在打开，避免并发首次调用泄漏句柄。 */
  const open = async (wantMain) => {
    if (db && (!wantMain || mainLoaded)) return db
    if (opening) {
      try { await opening } catch { /* 由本次调用重新确认错误 */ }
      return open(wantMain)
    }
    opening = wantMain ? openMain() : openDocs()
    try {
      return await opening
    } finally {
      opening = null
    }
  }

  const ensure = () => open(true)
  const ensureDocs = () => open(false)

  const q = (sql, ...params) => db.prepare(sql).all(...params)
  const one = (sql, ...params) => db.prepare(sql).get(...params)

  const bookRow = (name) => one('SELECT book_id, name, ord, chapter_count FROM books WHERE name = ?', name)

  return {
    get dbPath() { return dbPath },
    get docsPath() { return docsPath },
    get mainLoaded() { return mainLoaded },
    ensure,
    ensureDocs,

    async books() {
      await ensure()
      return q('SELECT name, testament, ord, chapter_count, verse_count, commentary_count FROM books ORDER BY ord')
          .map((r) => ({
            name: r.name, testament: r.testament, ord: r.ord,
            chapterCount: r.chapter_count, verseCount: r.verse_count,
            commentaryCount: r.commentary_count,
          }))
    },

    async book(name) {
      await ensure()
      const b = one('SELECT * FROM books WHERE name = ?', name)
      if (!b) return null
      const chapters = q('SELECT ch, verse_count, commentary_count FROM chapters WHERE book_id = ? ORDER BY ch', b.book_id)
          .map((r) => ({ ch: r.ch, verseCount: r.verse_count, commentaryCount: r.commentary_count }))
      return {
        book: {
          name: b.name, testament: b.testament, ord: b.ord,
          chapterCount: b.chapter_count, verseCount: b.verse_count,
          commentaryCount: b.commentary_count,
        },
        intro: b.intro,
        chapters,
      }
    },

    async verse(name, ch, v) {
      await ensure()
      const b = bookRow(name)
      if (!b) return null
      const row = one('SELECT * FROM verses WHERE book_id = ? AND ch = ? AND v = ?', b.book_id, ch, v)
      if (!row) return null
      const commentary = q('SELECT lemma, body FROM commentary WHERE verse_id = ? ORDER BY seq', row.verse_id)
          .map((e) => ({ lemma: e.lemma, body: e.body }))
      // 源语料里同一个 @经节@ 标注常被重复入库（全库 2264 组重复），展示前按 raw 去重。
      const seenXref = new Set()
      const xrefs = []
      for (const x of q('SELECT * FROM xrefs WHERE verse_id = ?', row.verse_id)) {
        if (seenXref.has(x.raw)) continue
        seenXref.add(x.raw)
        xrefs.push({
          raw: x.raw, book: x.target_book, ch: x.target_ch, v: x.target_v,
          kind: x.kind, resolved: Boolean(x.target_book),
        })
      }
      const workRefs = q('SELECT * FROM work_refs WHERE verse_id = ?', row.verse_id)
          .map((x) => ({
            raw: x.raw, abb: x.abb, title: x.title, kind: x.kind, chapterRef: x.chapter_ref,
          }))
      const citedTitles = q('SELECT title FROM cited_titles WHERE verse_id = ?', row.verse_id).map((x) => x.title)
      const pageRefs = q('SELECT page FROM page_refs WHERE verse_id = ? ORDER BY page', row.verse_id).map((x) => x.page)
      const prev = one(
        'SELECT ch, v FROM verses WHERE book_id = ? AND (ch < ? OR (ch = ? AND v < ?)) ORDER BY ch DESC, v DESC LIMIT 1',
        b.book_id, ch, ch, v,
      )
      const next = one(
        'SELECT ch, v FROM verses WHERE book_id = ? AND (ch > ? OR (ch = ? AND v > ?)) ORDER BY ch, v LIMIT 1',
        b.book_id, ch, ch, v,
      )
      return {
        book: name, ch, v, index: row.idx, text: row.text,
        commentary, xrefs, workRefs, citedTitles, pageRefs,
        citation: `SDA圣经注释·${name} ${ch}:${v}`,
        nav: { prev: prev ?? null, next: next ?? null },
      }
    },

    async chapter(name, ch, withCommentary = true) {
      await ensure()
      const b = bookRow(name)
      if (!b) return null
      const rows = q('SELECT verse_id, v, text FROM verses WHERE book_id = ? AND ch = ? ORDER BY v', b.book_id, ch)
      if (rows.length === 0) return null
      const comByVerse = new Map()
      const xrefByVerse = new Map()
      if (withCommentary) {
        for (const e of q(
          'SELECT co.verse_id, co.lemma, co.body FROM commentary co JOIN verses v ON v.verse_id = co.verse_id '
          + 'WHERE v.book_id = ? AND v.ch = ? ORDER BY co.verse_id, co.seq', b.book_id, ch)) {
          const list = comByVerse.get(e.verse_id) ?? []
          list.push({ lemma: e.lemma, body: e.body })
          comByVerse.set(e.verse_id, list)
        }
        for (const x of q(
          'SELECT x.verse_id, x.raw, x.target_book, x.target_ch, x.target_v, x.kind FROM xrefs x '
          + 'JOIN verses v ON v.verse_id = x.verse_id WHERE v.book_id = ? AND v.ch = ?', b.book_id, ch)) {
          const list = xrefByVerse.get(x.verse_id) ?? []
          if (!list.some((e) => e.raw === x.raw)) {
            list.push({ raw: x.raw, book: x.target_book, ch: x.target_ch, v: x.target_v, resolved: Boolean(x.target_book) })
          }
          xrefByVerse.set(x.verse_id, list)
        }
      }
      const verses = rows.map((r) => ({
        v: r.v, text: r.text,
        commentary: comByVerse.get(r.verse_id) ?? [],
        xrefs: xrefByVerse.get(r.verse_id) ?? [],
      }))
      const prev = one(
        'SELECT b.name AS book, c.ch AS ch FROM chapters c JOIN books b ON b.book_id = c.book_id '
        + 'WHERE (b.ord = ? AND c.ch < ?) OR b.ord < ? ORDER BY b.ord DESC, c.ch DESC LIMIT 1',
        b.ord, ch, b.ord,
      )
      const next = one(
        'SELECT b.name AS book, c.ch AS ch FROM chapters c JOIN books b ON b.book_id = c.book_id '
        + 'WHERE (b.ord = ? AND c.ch > ?) OR b.ord > ? ORDER BY b.ord, c.ch LIMIT 1',
        b.ord, ch, b.ord,
      )
      // with_commentary=false 时 verses 里没有注释，不能再按 verses 反推「有注释的节数」。
      const commentaryVerseCount = withCommentary
        ? verses.filter((x) => x.commentary.length > 0).length
        : one(
          'SELECT count(DISTINCT co.verse_id) AS c FROM commentary co '
          + 'JOIN verses v ON v.verse_id = co.verse_id WHERE v.book_id = ? AND v.ch = ?',
          b.book_id, ch,
        ).c
      return {
        book: name, ch, verseCount: verses.length,
        commentaryVerseCount,
        verses, nav: { prev: prev ?? null, next: next ?? null },
      }
    },

    /**
     * 三库检索。
     *
     * 合并策略：三个库各自按 bm25 排序后**按名次轮转**（经文 → 注释 → 文档 →
     * 经文 → …），再按 offset/limit 取窗口。旧实现是「先拼接后截断」，
     * 经文层命中一多就会把注释层、文档层的名额整体挤掉。
     */
    async search(text, scope = 'all', limit = 60, offset = 0) {
      const raw = String(text ?? '').trim()
      const take = Math.min(Math.max(Number(limit) || 60, 1), 100)
      const skip = Math.max(Number(offset) || 0, 0)
      const warnings = []
      let docsOnly = false

      if (scope === 'docs') {
        await ensureDocs()
      } else if (scope === 'bible' || scope === 'commentary') {
        await ensure()
      } else {
        try {
          await ensure()
        } catch (e) {
          // 没有主库时 all 只检索随插件的文档层；显式配置写错仍应报错，不能装作没配置。
          if (!(e instanceof MainDatabaseMissingError) || options.dbPath) throw e
          await ensureDocs()
          docsOnly = true
        }
      }
      if (docsOnly) {
        warnings.push('未找到主库 corpus.sqlite：本次只检索随插件安装的文档层，经文与注释未参与。要启用它们，请配置 shengdao-kb.dbPath 或 SHENGDAO_KB_DB。')
      }
      const hasMain = mainLoaded
      const ref = hasMain && scope !== 'docs' ? parseRef(raw) : null
      const zero = { bible: 0, commentary: 0, docs: 0 }

      // 1) 纯经节引用直接命中该节，不再把原串丢进全文索引。
      if (ref) {
        if (!ref.v) {
          return {
            query: raw, scope, ref, refKind: 'chapter', total: 0, counts: zero, hits: [],
            hint: `「${ref.book} ${ref.ch}」是章级引用，用 kb_chapter 读整章。`,
          }
        }
        const b = bookRow(ref.book)
        const row = b ? one(
          'SELECT v.*, b.name FROM verses v JOIN books b ON b.book_id = v.book_id '
          + 'WHERE v.book_id = ? AND v.ch = ? AND v.v = ?', b.book_id, ref.ch, ref.v,
        ) : null
        const hits = row ? [{
          type: 'verse', index: row.idx, book: row.name, ch: row.ch, v: row.v,
          text: row.text, snippet: snippet(row.text, raw), score: 0,
          commentaryCount: one('SELECT count(*) AS c FROM commentary WHERE verse_id = ?', row.verse_id).c,
        }] : []
        return {
          query: raw, scope, ref, refKind: 'verse', total: hits.length,
          counts: { ...zero, bible: hits.length }, hits,
          hint: '要看该节的全部注释用 kb_verse。',
        }
      }

      const terms = splitTerms(raw)
      const qt = mkQueryTerms(terms)
      if (!qt) {
        return {
          query: raw, scope, ref: null, total: 0, counts: zero, hits: [],
          ...(warnings.length > 0 ? { warnings } : {}),
        }
      }
      const needleOf = (s) => terms.find((t) => (s ?? '').includes(t)) ?? terms[0]

      const countFts = (table) => {
        if (!mainLoaded) return 0
        try { return one(`SELECT count(*) AS c FROM ${table} WHERE ${table} MATCH ?`, qt).c } catch { return 0 }
      }

      const loadBible = (n) => q(
        'SELECT rowid AS rid FROM verses_fts WHERE verses_fts MATCH ? ORDER BY bm25(verses_fts) LIMIT ?', qt, n,
      ).map(({ rid }) => {
        const v = one('SELECT v.*, b.name FROM verses v JOIN books b ON b.book_id = v.book_id WHERE v.verse_id = ?', rid)
        return {
          type: 'verse', index: v.idx, book: v.name, ch: v.ch, v: v.v,
          text: v.text, snippet: snippet(v.text, needleOf(v.text)), score: 0,
        }
      })

      const loadCommentary = (n) => q(
        'SELECT rowid AS rid FROM commentary_fts WHERE commentary_fts MATCH ? ORDER BY bm25(commentary_fts) LIMIT ?', qt, n,
      ).map(({ rid }) => {
        const x = one(
          'SELECT co.lemma, co.body, v.ch, v.v, v.idx, b.name FROM commentary co '
          + 'JOIN verses v ON v.verse_id = co.verse_id JOIN books b ON b.book_id = v.book_id WHERE co.com_id = ?', rid)
        return {
          type: 'commentary', index: x.idx, book: x.name, ch: x.ch, v: x.v,
          lemma: x.lemma, snippet: snippet(x.body, needleOf(x.body)), score: 0,
        }
      })

      const loadDocs = (n) => {
        try {
          return q(
            `SELECT rowid AS rid FROM ${docsDb}.docs_fts WHERE docs_fts MATCH ? ORDER BY rank LIMIT ?`, qt, n,
          ).map(({ rid }) => {
            const x = one(
              `SELECT s.heading, s.body, d.doc_id, d.title, d.corpus FROM ${docsDb}.doc_sections s `
              + `JOIN ${docsDb}.docs d ON d.doc_id = s.doc_id WHERE s.section_id = ?`, rid)
            return {
              type: 'doc', docId: x.doc_id, title: x.title, corpus: x.corpus,
              heading: x.heading, snippet: snippet(x.body, needleOf(x.body)), score: 0,
            }
          })
        } catch (e) {
          // 文档层索引坏了不能伪装成「没有命中」。
          warnings.push(`文档层检索失败：${e.message}`)
          return []
        }
      }

      const count = {
        bible: countFts('verses_fts'),
        commentary: countFts('commentary_fts'),
        docs: (() => {
          try { return one(`SELECT count(*) AS c FROM ${docsDb}.docs_fts WHERE docs_fts MATCH ?`, qt).c } catch { return 0 }
        })(),
      }
      const total = count.bible + count.commentary + count.docs
      const want = skip + take
      const envelope = (hits, shownTotal = total) => ({
        query: raw, scope, ref: null, total: shownTotal, counts: count, hits,
        ...(warnings.length > 0 ? { warnings } : {}),
        ...(shownTotal > skip + hits.length
          ? { hint: docsOnly
              ? `还有 ${shownTotal - skip - hits.length} 条未显示：用 offset 翻页。`
              : `还有 ${shownTotal - skip - hits.length} 条未显示：用 offset 翻页，或把 scope 设为 bible/commentary/docs 只看一层。` }
          : {}),
      })

      if (scope === 'docs' || !mainLoaded) {
        return envelope(loadDocs(want).slice(skip, skip + take), count.docs)
      }
      if (scope === 'bible' || scope === 'commentary') {
        const loaders = { bible: loadBible, commentary: loadCommentary, docs: loadDocs }
        return envelope(loaders[scope](want).slice(skip, skip + take), count[scope])
      }

      // 2) all：按名次轮转 b0 c0 d0 b1 c1 d1 ……，保证每层都有名额。
      const lists = [loadBible(want), loadCommentary(want), loadDocs(want)]
      const merged = []
      for (let i = 0; i < want; i++) {
        for (const list of lists) if (list[i]) merged.push(list[i])
      }
      return envelope(merged.slice(skip, skip + take))
    },

    async docs(text = '', corpus = '', limit = 20, offset = 0) {
      await ensureDocs()
      let rows = q(`SELECT doc_id, corpus, title, path, chars FROM ${docsDb}.docs ORDER BY corpus, title`)
      if (corpus) rows = rows.filter((r) => r.corpus === corpus)
      if (text) {
        const ql = String(text).toLowerCase()
        const ids = new Set(rows
          .filter((r) => (r.title ?? '').toLowerCase().includes(ql) || (r.path ?? '').toLowerCase().includes(ql))
          .map((r) => r.doc_id))
        const qt = mkQuery(text)
        if (qt) {
          try {
            for (const x of q(
              `SELECT DISTINCT s.doc_id FROM ${docsDb}.docs_fts JOIN ${docsDb}.doc_sections s ON s.section_id = docs_fts.rowid WHERE docs_fts MATCH ?`, qt)) {
              ids.add(x.doc_id)
            }
          } catch { /* docs_fts 可能为空 */ }
        }
        rows = rows.filter((r) => ids.has(r.doc_id))
      }
      const take = Math.min(Math.max(Number(limit) || 20, 1), 100)
      const skip = Math.max(Number(offset) || 0, 0)
      return {
        total: rows.length,
        docs: rows.slice(skip, skip + take).map((r) => ({
          docId: r.doc_id, corpus: r.corpus, title: r.title, chars: r.chars,
        })),
      }
    },

    async doc(docId) {
      await ensureDocs()
      const d = one(`SELECT * FROM ${docsDb}.docs WHERE doc_id = ?`, docId)
      if (!d) return null
      const sections = q(`SELECT heading, body FROM ${docsDb}.doc_sections WHERE doc_id = ? ORDER BY ord`, docId)
          .map((s) => ({ heading: s.heading, body: s.body }))
      return {
        doc: { docId: d.doc_id, corpus: d.corpus, title: d.title, chars: d.chars },
        sections,
      }
    },

    async stats() {
      let mainError = null
      try {
        await ensure()
      } catch (e) {
        if (!(e instanceof MainDatabaseMissingError)) throw e
        mainError = e
      }
      if (!mainLoaded) await ensureDocs()
      const cnt = (t) => one(`SELECT count(*) AS c FROM ${t}`).c
      const docs = cnt(`${docsDb}.docs`)
      const sections = cnt(`${docsDb}.doc_sections`)
      if (!mainLoaded) {
        return {
          mainAvailable: false, books: null, chapters: null, verses: null,
          commentaryEntries: null, xrefs: null, workRefs: null, citedTitles: null, pageRefs: null,
          docs, sections, dbPath: null, docsDbPath: docsPath,
          warning: mainError?.message ?? '未找到主库 corpus.sqlite。',
        }
      }
      return {
        mainAvailable: true,
        books: cnt('books'), chapters: cnt('chapters'), verses: cnt('verses'),
        commentaryEntries: cnt('commentary'), xrefs: cnt('xrefs'),
        workRefs: cnt('work_refs'), citedTitles: cnt('cited_titles'),
        pageRefs: cnt('page_refs'), docs, sections,
        dbPath, docsDbPath: docsPath,
      }
    },

    close() {
      if (db) { try { db.close() } catch { /* ignore */ } }
      db = null
      dbPath = null
      mainLoaded = false
      docsDb = 'main'
    },
  }
}
