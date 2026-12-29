/**
 * 圣道知识库 — DeepSeek Harness 插件。
 *
 * 在 `ctx.tools` 上注册 7 个模型可见工具，直接读本地 `corpus.sqlite`
 * （《SDA圣经注释》66 卷，内嵌和合本经文；以及怀爱伦著作、安德烈圣经注释、
 *  基本信仰二十八条三份文档层语料）。
 * 无需常驻服务、无端口、无外部依赖，只有 Node 内置的 `node:sqlite`。
 *
 * @module dsh-plugin-shengdao-kb
 */
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { createKb } from './kb.js'
import {
  booksOutputSchema,
  chapterOutputSchema,
  docOutputSchema,
  docsOutputSchema,
  makeRenders,
  searchOutputSchema,
  statsOutputSchema,
  verseOutputSchema,
} from './format.js'

/** Cordis 插件名（与 bundle 行的 id 一致）。 */
export const name = 'shengdao-kb'

/** 依赖的工具注册表服务。 */
export const inject = ['tools']

/** 插件配置。 */
export const Config = z.object({
  dbPath: z
    .string()
    .default('')
    .description('主库 corpus.sqlite（经文/注释）的绝对路径，该文件不随插件仓库发布。留空则按环境变量 SHENGDAO_KB_DB、DSH_HOME 与插件相对位置自动查找；主库缺失时仍可使用自带文档库的 kb_docs / kb_doc / kb_search(scope=docs)。'),
  maxOutputChars: z
    .number()
    .step(1)
    .min(2_000)
    .max(400_000)
    .default(30_000)
    .description('单个工具一次返回给模型的最大字符数（默认 30000）。'),
})

const CALL_TIMEOUT_MS = 20_000

const D_VERSE = [
  '查《SDA圣经注释》里某一节的完整内容：和合本经文 + 该节全部注释（按词条分条）+ 交叉引用 + 所引著作 + 原书页码。',
  '这是查经、预备讲道与核对经文原文的首选工具。卷名必须是 kb_books 列出的 66 卷中文全名（如「诗篇」「约翰福音」）。',
].join(' ')

const D_SEARCH = [
  '在《SDA圣经注释》66 卷和合本经文、逐节注释、文档层（怀爱伦著作 / 安德烈圣经注释 / 基本信仰二十八条）三库中做中文检索，1 个字起即可用。',
  'scope 可选 all（默认，三库按名次轮转，各层都有名额）/ bible / commentary / docs。',
  '返回分库命中数（经文 / 注释 / 文档），可据此判断要不要换 scope 深挖；offset 翻页，limit 默认 60、最大 100。',
  '多个词用空格或顿号分隔 → 按 AND 组合（如「安息日 创造」）；「诗139:13」这类纯经节引用直接返回该节，不进全文搜索。',
  '底层是精确子串匹配，不做同义或分词扩展；查「安息日的安息」就原样输入这几个字。',
  '插件自带文档层（101 篇），没有主库 corpus.sqlite 时 scope=all 只检索文档层并给出 warnings；scope=bible/commentary 会明确报缺少主库。',
].join(' ')

const D_CHAPTER = [
  '取整章的和合本经文与逐节注释。适合通读一章、或对照同一章内多节注释。',
  '长章内容较多（诗篇 119 有 176 节），可把 with_commentary 设为 false 只取经文。',
].join(' ')

const D_BOOKS = '列出 66 卷的卷名、约/新约归属、章数、节数、有注释的节数。不确定卷名怎么写时先调它。'

const D_DOCS = '列文档层语料：怀爱伦著作 5 本 + 安德烈圣经注释 67 篇（66 卷 + 新约导读）+ 基本信仰二十八条 29 篇（28 章 + 前言）。可按标题/正文关键词与 corpus 过滤。'

const D_DOC = '按 docId 读一篇文档的全文（分节）。docId 从 kb_docs 取得。'

const D_STATS = '知识库规模与数据边界（卷/章/节/注释条目/交叉引用/文档数），用于自检与向用户说明覆盖范围。'

/**
 * 注册全部工具。
 *
 * @param ctx - 插件上下文（提供 `ctx.tools`）。
 * @param config - 已校验的插件配置。
 */
export function apply(ctx, config) {
  const settings = {
    dbPath: typeof config?.dbPath === 'string' ? config.dbPath.trim() : '',
    maxOutputChars: Number.isFinite(config?.maxOutputChars) ? config.maxOutputChars : 30_000,
  }
  const kb = createKb({ dbPath: settings.dbPath || undefined })
  const render = makeRenders(settings)

  // 插件卸载/热重载时释放数据库句柄。Cordis 4 的清理钩子是 ctx.effect(fn)：
  // fn 返回的函数会在 fiber dispose 时执行。旧写法 ctx.on('dispose') 在 Cordis 4 里
  // 没有对应事件，钩子从不触发，于是每次热重载都泄漏一个 SQLite 句柄并锁住库文件
  // （Windows 上表现为重建 corpus.sqlite 时 WinError 32）。
  try {
    if (typeof ctx.effect === 'function') ctx.effect(() => () => kb.close())
    else ctx.on?.('dispose', () => kb.close())
  } catch { /* 忽略：非致命 */ }

  const register = (tool) => ctx.tools.register(defineTool(tool))

  register({
    name: 'kb_verse',
    description: D_VERSE,
    parameters: {
      book: { type: 'string', required: true, description: '卷名全名，如「诗篇」「约翰福音」「创世记」。' },
      ch: { type: 'integer', required: true, description: '章号。' },
      v: { type: 'integer', required: true, description: '节号。' },
    },
    output: { schema: verseOutputSchema, render: render.verse },
    timeoutMs: CALL_TIMEOUT_MS,
    isConcurrencySafe: () => true,
    async execute(args) {
      const book = typeof args.book === 'string' ? args.book.trim() : ''
      if (!book) throw new Error('book 不能为空，请传 66 卷中文全名（可用 kb_books 查询）。')
      const ch = Number(args.ch)
      const v = Number(args.v)
      if (!Number.isInteger(ch) || ch < 1) throw new Error('ch 必须是正整数。')
      if (!Number.isInteger(v) || v < 1) throw new Error('v 必须是正整数。')
      const hit = await kb.verse(book, ch, v)
      if (!hit) throw new Error(`查不到 ${book} ${ch}:${v}。卷名需为 66 卷全名，且章/节必须在范围内。`)
      return hit
    },
    presentCall(args) {
      return {
        card: 'generic',
        title: `查经节：${args.book ?? ''} ${args.ch ?? ''}:${args.v ?? ''}`,
        kind: 'read',
        rawInput: { book: args.book, ch: args.ch, v: args.v },
      }
    },
  })

  register({
    name: 'kb_search',
    description: D_SEARCH,
    parameters: {
      q: { type: 'string', required: true, description: '检索词，如「安息日」「因信称义」；多个词用空格/顿号分隔按 AND 组合（「安息日 创造」）；也可直接写经节「诗139:13」。' },
      scope: { type: 'string', description: '检索范围：all（默认，三库轮转）/ bible / commentary / docs。' },
      limit: { type: 'integer', description: '返回条数，默认 60，最大 100；只想扫一眼可传 8–30。' },
      offset: { type: 'integer', description: '跳过前 N 条，用于翻页（默认 0）。' },
    },
    output: { schema: searchOutputSchema, render: render.search },
    timeoutMs: CALL_TIMEOUT_MS,
    isConcurrencySafe: () => true,
    async execute(args) {
      const q = typeof args.q === 'string' ? args.q.trim() : ''
      if (!q) throw new Error('q 不能为空。')
      const scope = ['all', 'bible', 'commentary', 'docs'].includes(args.scope) ? args.scope : 'all'
      const limit = Number.isFinite(Number(args.limit)) ? Math.min(Math.max(Number(args.limit), 1), 100) : 60
      const offset = Number.isFinite(Number(args.offset)) ? Math.max(Number(args.offset), 0) : 0
      return kb.search(q, scope, limit, offset)
    },
    presentCall(args) {
      return {
        card: 'generic',
        title: `检索知识库：${typeof args.q === 'string' ? args.q.slice(0, 60) : ''}`,
        kind: 'search',
        rawInput: { q: args.q, scope: args.scope, limit: args.limit },
      }
    },
  })

  register({
    name: 'kb_chapter',
    description: D_CHAPTER,
    parameters: {
      book: { type: 'string', required: true, description: '卷名全名。' },
      ch: { type: 'integer', required: true, description: '章号。' },
      with_commentary: { type: 'boolean', description: '是否包含注释，默认 true。' },
    },
    output: { schema: chapterOutputSchema, render: render.chapter },
    timeoutMs: CALL_TIMEOUT_MS,
    isConcurrencySafe: () => true,
    async execute(args) {
      const book = typeof args.book === 'string' ? args.book.trim() : ''
      if (!book) throw new Error('book 不能为空。')
      const ch = Number(args.ch)
      if (!Number.isInteger(ch) || ch < 1) throw new Error('ch 必须是正整数。')
      const withCommentary = args.with_commentary === undefined ? true : args.with_commentary === true
      const hit = await kb.chapter(book, ch, withCommentary)
      if (!hit) throw new Error(`查不到 ${book} 第 ${ch} 章。`)
      return hit
    },
    presentCall(args) {
      return {
        card: 'generic',
        title: `读整章：${args.book ?? ''} 第 ${args.ch ?? ''} 章`,
        kind: 'read',
        rawInput: { book: args.book, ch: args.ch },
      }
    },
  })

  register({
    name: 'kb_books',
    description: D_BOOKS,
    parameters: {},
    output: { schema: booksOutputSchema, render: render.books },
    timeoutMs: CALL_TIMEOUT_MS,
    isConcurrencySafe: () => true,
    async execute() {
      return { books: await kb.books() }
    },
    presentCall() {
      return { card: 'generic', title: '列出圣经 66 卷', kind: 'read', rawInput: {} }
    },
  })

  register({
    name: 'kb_docs',
    description: D_DOCS,
    parameters: {
      q: { type: 'string', description: '可选关键词，同时匹配标题与正文。' },
      corpus: { type: 'string', description: '可选语料：egw（怀爱伦著作）/ andrews（安德烈圣经注释）/ beliefs（基本信仰二十八条）。' },
      limit: { type: 'integer', description: '返回条数，默认 20。' },
    },
    output: { schema: docsOutputSchema, render: render.docs },
    timeoutMs: CALL_TIMEOUT_MS,
    isConcurrencySafe: () => true,
    async execute(args) {
      const q = typeof args.q === 'string' ? args.q.trim() : ''
      const corpus = typeof args.corpus === 'string' ? args.corpus.trim() : ''
      const limit = Number.isFinite(Number(args.limit)) ? Math.min(Math.max(Number(args.limit), 1), 100) : 20
      return kb.docs(q, corpus, limit, 0)
    },
    presentCall() {
      return { card: 'generic', title: '列出文档层语料', kind: 'read', rawInput: {} }
    },
  })

  register({
    name: 'kb_doc',
    description: D_DOC,
    parameters: {
      id: { type: 'integer', required: true, description: '文档 id（docId），从 kb_docs 获取。' },
    },
    output: { schema: docOutputSchema, render: render.doc },
    timeoutMs: CALL_TIMEOUT_MS,
    isConcurrencySafe: () => true,
    async execute(args) {
      const id = Number(args.id)
      if (!Number.isInteger(id) || id < 1) throw new Error('id 必须是正整数。')
      const hit = await kb.doc(id)
      if (!hit) throw new Error(`查不到 docId=${id}。请先用 kb_docs 查询可用的 docId。`)
      return hit
    },
    presentCall(args) {
      return { card: 'generic', title: `读文档 #${args.id ?? ''}`, kind: 'read', rawInput: { id: args.id } }
    },
  })

  register({
    name: 'kb_stats',
    description: D_STATS,
    parameters: {},
    output: { schema: statsOutputSchema, render: render.stats },
    timeoutMs: CALL_TIMEOUT_MS,
    isConcurrencySafe: () => true,
    async execute() {
      return kb.stats()
    },
    presentCall() {
      return { card: 'generic', title: '知识库规模统计', kind: 'read', rawInput: {} }
    },
  })
}
