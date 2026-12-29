/**
 * 单进程自测（不 spawn 子进程，沙箱内也能跑）。
 *
 * 运行：node test/selftest.mjs
 * 覆盖：纯函数 + 真实数据库查询 + 插件注册与 execute/render。
 * 需要 test/../node_modules 下存在 @deepseek-ai/* 桩（仅离线测试用，交付前删除）。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { mkFts, mkQuery, mkQueryTerms, parseRef, snippet, splitTerms, createKb } from '../lib/kb.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)

const NM = path.join(ROOT, 'node_modules')
const STUBS = path.join(HERE, 'stubs')

/** 临时装桩：宿主提供的 @deepseek-ai/* 在离线环境不存在，测试后立即移除。 */
function installStubs() {
  if (fs.existsSync(NM)) return
  fs.mkdirSync(path.join(NM, '@deepseek-ai'), { recursive: true })
  for (const pkg of fs.readdirSync(path.join(STUBS, '@deepseek-ai'))) {
    fs.cpSync(path.join(STUBS, '@deepseek-ai', pkg), path.join(NM, '@deepseek-ai', pkg), { recursive: true })
  }
}

function removeStubs() {
  fs.rmSync(NM, { recursive: true, force: true })
}

installStubs()

let pass = 0
let fail = 0
const failures = []

async function t(label, fn) {
  try {
    await fn()
    pass += 1
    process.stdout.write(`  ✓ ${label}\n`)
  } catch (e) {
    fail += 1
    failures.push(`${label}: ${e.message}`)
    process.stdout.write(`  ✗ ${label}\n      ${e.message}\n`)
  }
}

/**
 * 校验宿主 render 契约：必须返回内容块数组 [{type:'text', text}]。
 * 返回拼接后的纯文本，供后续内容断言。
 */
function renderText(tool, args, value) {
  const blocks = tool.output.render(args, value)
  assert.ok(Array.isArray(blocks), 'render 必须返回内容块数组')
  assert.ok(typeof blocks.some === 'function', '返回值的 .some 必须可用（宿主会调用）')
  assert.ok(blocks.length > 0, 'render 不能返回空数组')
  for (const b of blocks) {
    assert.equal(b.type, 'text', '内容块 type 必须为 text')
    assert.equal(typeof b.text, 'string', '内容块 text 必须为字符串')
  }
  return blocks.map((b) => b.text).join('\n')
}

function section(title) {
  process.stdout.write(`\n[${title}]\n`)
}

// ---------------------------------------------------------------- 纯函数
section('纯函数')
await t('mkFts 给 CJK 加空格、保留非 CJK', () => {
  assert.equal(mkFts('创1:1'), ' 创 1:1')
  assert.equal(mkFts(''), '')
})
await t('mkQuery 产出带引号的短语', () => {
  assert.equal(mkQuery('安息日'), '"安 息 日"')
  assert.equal(mkQuery('  '), '')
  assert.equal(mkQuery('a"b'), '"a b"')
})
await t('parseRef 解析多种引用写法', () => {
  assert.deepEqual(parseRef('诗139:13'), { book: '诗篇', ch: 139, v: 13 })
  assert.deepEqual(parseRef('诗篇139'), { book: '诗篇', ch: 139, v: null })
  assert.deepEqual(parseRef('约3:16'), { book: '约翰福音', ch: 3, v: 16 })
  assert.equal(parseRef('安息日'), null)
  assert.equal(parseRef('139'), null)
})
await t('splitTerms / mkQueryTerms 支持多词 AND', () => {
  assert.deepEqual(splitTerms('安息日 创造'), ['安息日', '创造'])
  assert.deepEqual(splitTerms('安息日、创造'), ['安息日', '创造'])
  assert.deepEqual(splitTerms('   '), [])
  assert.equal(mkQueryTerms('安息日'), '"安 息 日"')
  assert.equal(mkQueryTerms('安息日 创造'), '"安 息 日" AND "创 造"')
})
await t('snippet 截取命中上下文', () => {
  const s = snippet('前面很多字'.repeat(20) + '安息日' + '后面很多字'.repeat(20), '安息日', 8)
  assert.ok(s.includes('安息日'))
  assert.ok(s.startsWith('…') && s.endsWith('…'))
})

// ---------------------------------------------------------------- 数据层
section('数据层（真实 corpus.sqlite）')
const kb = createKb()
await t('stats 规模正确', async () => {
  const s = await kb.stats()
  assert.equal(s.books, 66)
  assert.equal(s.chapters, 1189)
  assert.equal(s.verses, 31102)
  assert.equal(s.docs, 101)
  assert.equal(s.sections, 1983)
})
await t('books 66 卷、首卷创世记', async () => {
  const b = await kb.books()
  assert.equal(b.length, 66)
  assert.equal(b[0].name, '创世记')
  assert.equal(b[65].name, '启示录')
})
await t('verse 创1:1 经文逐字正确', async () => {
  const v = await kb.verse('创世记', 1, 1)
  assert.equal(v.text, '起初上帝创造天地。')
  assert.equal(v.commentary.length, 10)
  assert.equal(v.citation, 'SDA圣经注释·创世记 1:1')
})
await t('verse 诗139:13 注释词条正确', async () => {
  const v = await kb.verse('诗篇', 139, 13)
  assert.equal(v.commentary.length, 3)
  assert.deepEqual(v.commentary.map((e) => e.lemma), ['是你所造的', '肺腑', '已覆庇'])
})
await t('verse 约翰福音3:16 带交叉引用', async () => {
  const v = await kb.verse('约翰福音', 3, 16)
  assert.ok(v.text.startsWith('上帝爱世人'))
  assert.ok(v.xrefs.length > 0)
  assert.ok(v.xrefs.every((x) => typeof x.resolved === 'boolean'))
  // 源库同一 @经节@ 会重复入库；返回前必须按 raw 去重（该节约 11 行 → 8 条）。
  assert.equal(v.xrefs.length, new Set(v.xrefs.map((x) => x.raw)).size)
  assert.equal(v.xrefs.length, 8)
})
await t('chapter 俄巴底亚书1 共 21 节', async () => {
  const c = await kb.chapter('俄巴底亚书', 1)
  assert.equal(c.verseCount, 21)
  assert.equal(c.commentaryVerseCount, 21)
})
await t('chapter 诗篇119 共 176 节', async () => {
  const c = await kb.chapter('诗篇', 119)
  assert.equal(c.verseCount, 176)
})
await t('chapter with_commentary=false 仍报真实有注释节数', async () => {
  const c = await kb.chapter('诗篇', 119, false)
  assert.equal(c.verseCount, 176)
  // 该章 DB 里有 179 条注释分布在第 154 节上；关掉注释渲染不应把这个数字算成 0。
  assert.equal(c.commentaryVerseCount, 154)
  assert.ok(c.verses.every((v) => v.commentary.length === 0))
})
await t('search 2 字「安息」可命中', async () => {
  const r = await kb.search('安息', 'commentary', 3)
  assert.ok(r.total > 100, `total=${r.total}`)
})
await t('search 「安息日」注释层 389 命中', async () => {
  const r = await kb.search('安息日', 'commentary', 3)
  assert.equal(r.total, 389)
})
await t('search all 三库轮转，不再被经文挤满', async () => {
  const r = await kb.search('安息日', 'all', 9)
  assert.deepEqual(r.counts, { bible: 135, commentary: 389, docs: 248 })
  assert.equal(r.total, 772)
  assert.deepEqual(r.hits.map((h) => h.type),
    ['verse', 'commentary', 'doc', 'verse', 'commentary', 'doc', 'verse', 'commentary', 'doc'])
})
await t('search offset 翻页不重复', async () => {
  const key = (h) => `${h.type}:${h.index ?? h.docId}:${h.heading ?? h.lemma ?? ''}`
  const p1 = await kb.search('安息日', 'all', 9, 0)
  const p2 = await kb.search('安息日', 'all', 9, 9)
  assert.equal(p2.hits.length, 9)
  const seen = new Set(p1.hits.map(key))
  assert.ok(p2.hits.every((h) => !seen.has(key(h))), '第二页与第一页重复')
})
await t('search 多词按 AND 组合', async () => {
  const single = await kb.search('安息日', 'all', 1)
  const both = await kb.search('安息日 创造', 'all', 1)
  assert.ok(both.total > 0)
  assert.ok(both.total < single.total, `AND 应比单词更少：${both.total} vs ${single.total}`)
})
await t('search 经节引用直接返回该节', async () => {
  const r = await kb.search('诗139:13', 'all', 3)
  assert.equal(r.refKind, 'verse')
  assert.deepEqual(r.ref, { book: '诗篇', ch: 139, v: 13 })
  assert.equal(r.hits.length, 1)
  assert.equal(r.hits[0].index, '诗篇 139:13')
  assert.ok(r.hits[0].commentaryCount > 0)
})
await t('search 章级引用给出提示而不瞎搜', async () => {
  const r = await kb.search('诗139')
  assert.equal(r.refKind, 'chapter')
  assert.equal(r.hits.length, 0)
})
await t('docs 覆盖三份语料共 101 篇', async () => {
  const d = await kb.docs('', '', 100)
  assert.equal(d.total, 101)
  assert.deepEqual([...new Set(d.docs.map((x) => x.corpus))].sort(), ['andrews', 'beliefs', 'egw'])
  const egw = await kb.docs('', 'egw', 20)
  assert.equal(egw.total, 5)
  assert.ok(egw.docs.some((x) => x.title === '善恶之争'))
})
await t('doc 读取分节', async () => {
  const d = await kb.doc(1)
  assert.ok(d.sections.length > 10)
  assert.ok(d.doc.chars > 100000)
})
kb.close()

// ---------------------------------------------------------------- 插件外壳
section('插件外壳')
const { apply, name, Config, inject } = await import('../lib/index.js')

function collect(config) {
  const tools = new Map()
  const ctx = {
    tools: { register: (x) => { tools.set(x.name, x) } },
    on: () => {},
  }
  apply(ctx, config)
  return tools
}

await t('插件名与注入声明', () => {
  assert.equal(name, 'shengdao-kb')
  assert.deepEqual(inject, ['tools'])
  assert.ok(Config && typeof Config === 'object')
})
await t('注册 7 个工具且契约完整', () => {
  const tools = collect({})
  assert.deepEqual([...tools.keys()].sort(),
    ['kb_books', 'kb_chapter', 'kb_doc', 'kb_docs', 'kb_search', 'kb_stats', 'kb_verse'])
  for (const [n, tool] of tools) {
    assert.ok(tool.description.length > 10, `${n} 描述过短`)
    assert.equal(typeof tool.execute, 'function', `${n} 缺 execute`)
    assert.ok(tool.output?.schema, `${n} 缺 schema`)
    assert.equal(typeof tool.output?.render, 'function', `${n} 缺 render`)
  }
})
await t('kb_verse execute + render 带出处', async () => {
  const tool = collect({}).get('kb_verse')
  const v = await tool.execute({ book: '诗篇', ch: 139, v: 13 }, {})
  assert.equal(v.commentary.length, 3)
  const text = renderText(tool, {}, v)
  assert.match(text, /【和合本】/)
  assert.match(text, /出处：SDA圣经注释·诗篇 139:13/)
})
await t('kb_search execute + render', async () => {
  const tool = collect({}).get('kb_search')
  const r = await tool.execute({ q: '安息日', scope: 'commentary', limit: 2 }, {})
  assert.equal(r.total, 389)
  assert.match(renderText(tool, {}, r), /共 389 条命中/)
})
await t('kb_chapter / kb_books / kb_docs / kb_doc / kb_stats 可执行', async () => {
  const tools = collect({})
  assert.equal((await tools.get('kb_books').execute({}, {})).books.length, 66)
  assert.equal((await tools.get('kb_chapter').execute({ book: '俄巴底亚书', ch: 1 }, {})).verseCount, 21)
  assert.equal((await tools.get('kb_docs').execute({}, {})).total, 101)
  assert.ok((await tools.get('kb_doc').execute({ id: 1 }, {})).sections.length > 0)
  assert.equal((await tools.get('kb_stats').execute({}, {})).verses, 31102)
})
await t('非法参数抛可读错误', async () => {
  const tool = collect({}).get('kb_verse')
  await assert.rejects(() => tool.execute({ book: '诗篇', ch: 139, v: 999 }, {}), /查不到/)
  await assert.rejects(() => tool.execute({ book: '', ch: 1, v: 1 }, {}), /book 不能为空/)
})
await t('主库路径错误时经文工具报错，文档工具仍可用', async () => {
  const tools = collect({ dbPath: 'C:/nope/corpus.sqlite' })
  await assert.rejects(
    () => tools.get('kb_books').execute({}, {}),
    (e) => e.code === 'SHENGDAO_KB_MAIN_MISSING' && /shengdao-kb\.dbPath/.test(e.message),
  )
  await assert.rejects(() => tools.get('kb_search').execute({ q: '安息日', scope: 'all' }, {}), /找不到知识库数据库/)
  assert.equal((await tools.get('kb_docs').execute({}, {})).total, 101)
  const hits = await tools.get('kb_search').execute({ q: '安息日', scope: 'docs', limit: 3 }, {})
  assert.ok(hits.total > 0 && hits.hits.every((h) => h.type === 'doc'))
  const stats = await tools.get('kb_stats').execute({}, {})
  assert.equal(stats.mainAvailable, false)
  assert.match(renderText(tools.get('kb_stats'), {}, stats), /仅文档层可用/)
})
await t('maxOutputChars 生效但不截断正常返回', async () => {
  const tool = collect({ maxOutputChars: 2000 }).get('kb_chapter')
  const c = await tool.execute({ book: '俄巴底亚书', ch: 1 }, {})
  const out = renderText(tool, {}, c)
  assert.ok(out.length <= 2000 + 200, `len=${out.length}`)
})

await t('全部 7 个工具的 render 都返回内容块数组', async () => {
  const tools = collect({})
  const cases = [
    ['kb_verse', await tools.get('kb_verse').execute({ book: '诗篇', ch: 139, v: 13 }, {})],
    ['kb_chapter', await tools.get('kb_chapter').execute({ book: '俄巴底亚书', ch: 1 }, {})],
    ['kb_search', await tools.get('kb_search').execute({ q: '安息日', limit: 2 }, {})],
    ['kb_books', await tools.get('kb_books').execute({}, {})],
    ['kb_docs', await tools.get('kb_docs').execute({}, {})],
    ['kb_doc', await tools.get('kb_doc').execute({ id: 1 }, {})],
    ['kb_stats', await tools.get('kb_stats').execute({}, {})],
  ]
  for (const [name, value] of cases) {
    const blocks = tools.get(name).output.render({}, value)
    assert.ok(Array.isArray(blocks) && blocks.length > 0, `${name} 的 render 必须是内容块数组`)
    assert.equal(blocks[0].type, 'text', `${name} 内容块 type 错误`)
  }
})

// ---------------------------------------------------------------- 汇总
const summary = [`\n结果：通过 ${pass} / 失败 ${fail}`]
if (fail > 0) summary.push('失败项：', ...failures.map((f) => `  - ${f}`))
const report = summary.join('\n')
fs.writeFileSync(path.join(ROOT, 'selftest-report.txt'), report + '\n', 'utf8')
process.stdout.write(report + '\n')
removeStubs()
process.exit(fail === 0 ? 0 : 1)
