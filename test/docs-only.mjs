/**
 * 干净克隆自测：仓库只带 data/docs.sqlite 时也必须能用文档层工具。
 *
 * 运行：npm test（或 node test/docs-only.mjs）
 * 需要 corpus.sqlite 的完整体检见 `npm run test:full`。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  MainDatabaseMissingError,
  createKb,
  dbCandidates,
  resolveDbPath,
} from '../lib/kb.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const NM = path.join(ROOT, 'node_modules')
const STUBS = path.join(HERE, 'stubs', '@deepseek-ai')

let installedStubs = false
if (!fs.existsSync(NM)) {
  fs.mkdirSync(path.join(NM, '@deepseek-ai'), { recursive: true })
  for (const pkg of fs.readdirSync(STUBS)) {
    fs.cpSync(path.join(STUBS, pkg), path.join(NM, '@deepseek-ai', pkg), { recursive: true })
  }
  installedStubs = true
}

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

function renderText(tool, args, value) {
  const blocks = tool.output.render(args, value)
  assert.ok(Array.isArray(blocks) && blocks.length > 0)
  assert.equal(blocks[0].type, 'text')
  return blocks.map((b) => b.text).join('\n')
}

process.stdout.write('\n[无主库：只靠仓库自带 docs.sqlite]\n')
const kb = createKb({ mainCandidates: [], env: {} })

await t('stats 报告仅文档层可用，不抛缺库异常', async () => {
  const s = await kb.stats()
  assert.equal(s.mainAvailable, false)
  assert.equal(s.docs, 101)
  assert.equal(s.sections, 1983)
  assert.equal(s.books, null)
  assert.equal(s.dbPath, null)
  assert.match(s.docsDbPath, /data[\\/]docs\.sqlite$/)
  assert.match(s.warning, /找不到知识库数据库 corpus\.sqlite/)
  assert.match(s.warning, /shengdao-kb\.dbPath/)
})

await t('docs/doc 在无主库时可用', async () => {
  const list = await kb.docs('', '', 100)
  assert.equal(list.total, 101)
  assert.deepEqual([...new Set(list.docs.map((x) => x.corpus))].sort(), ['andrews', 'beliefs', 'egw'])
  const hit = await kb.doc(1)
  assert.ok(hit.sections.length > 10)
  assert.ok(hit.doc.chars > 100000)
  const filtered = await kb.docs('安息日', 'egw', 20)
  assert.ok(filtered.total > 0)
})

await t('scope=docs 与 scope=all 都能检索文档层', async () => {
  const only = await kb.search('安息日', 'docs', 3)
  assert.equal(only.counts.docs, 248)
  assert.equal(only.total, 248)
  assert.equal(only.hits.length, 3)
  assert.ok(only.hits.every((h) => h.type === 'doc'))

  const all = await kb.search('安息日', 'all', 9)
  assert.deepEqual(all.counts, { bible: 0, commentary: 0, docs: 248 })
  assert.equal(all.hits.length, 9)
  assert.ok(all.hits.every((h) => h.type === 'doc'))
  assert.match(all.warnings.join('\n'), /只检索随插件安装的文档层/)
})

await t('经文/注释工具报可操作错误并保留错误码', async () => {
  for (const run of [
    () => kb.books(),
    () => kb.verse('创世记', 1, 1),
    () => kb.chapter('创世记', 1),
    () => kb.search('安息日', 'bible', 3),
    () => kb.search('安息日', 'commentary', 3),
  ]) {
    await assert.rejects(run, (e) => {
      assert.ok(e instanceof MainDatabaseMissingError)
      assert.equal(e.code, 'SHENGDAO_KB_MAIN_MISSING')
      assert.match(e.message, /文档库不受影响/)
      assert.match(e.message, /kb_search\(scope="docs"\)/)
      return true
    })
  }
})

await t('自动查找路径包含 DSH_HOME 下的共享知识库', () => {
  const env = { DSH_HOME: 'X:/dsh-test-home' }
  const list = dbCandidates(env)
  assert.ok(list.includes(path.join(env.DSH_HOME, 'shengdao-kb', 'kb', 'data', 'corpus.sqlite')))
  assert.equal(resolveDbPath('C:/definitely-not-here/corpus.sqlite', env, list), null)
})

kb.close()

process.stdout.write('\n[插件外壳：主库配置错误时文档工具仍可用]\n')
const { apply, Config } = await import('../lib/index.js')

function collect(config) {
  const tools = new Map()
  let cleanup = null
  const ctx = {
    tools: { register: (x) => { tools.set(x.name, x) } },
    effect: (fn) => { const off = fn(); if (typeof off === 'function') cleanup = off },
    on: () => {},
  }
  apply(ctx, config)
  return { tools, close: () => cleanup?.() }
}

const shell = collect({ dbPath: 'C:/definitely-not-here/corpus.sqlite' })

await t('7 个工具照常注册，配置仍为 schema', () => {
  assert.ok(Config && typeof Config === 'object')
  assert.deepEqual([...shell.tools.keys()].sort(),
    ['kb_books', 'kb_chapter', 'kb_doc', 'kb_docs', 'kb_search', 'kb_stats', 'kb_verse'])
})

await t('kb_docs / kb_doc / kb_search(scope=docs) 经外壳执行成功', async () => {
  assert.equal((await shell.tools.get('kb_docs').execute({ limit: 100 }, {})).total, 101)
  assert.ok((await shell.tools.get('kb_doc').execute({ id: 1 }, {})).sections.length > 0)
  const r = await shell.tools.get('kb_search').execute({ q: '安息日', scope: 'docs', limit: 2 }, {})
  assert.equal(r.total, 248)
  assert.match(renderText(shell.tools.get('kb_search'), {}, r), /共 248 条命中/)
})

await t('kb_stats render 明示降级，不把主库记为 0', async () => {
  const s = await shell.tools.get('kb_stats').execute({}, {})
  assert.equal(s.mainAvailable, false)
  assert.equal(s.books, null)
  assert.equal(s.docs, 101)
  const text = renderText(shell.tools.get('kb_stats'), {}, s)
  assert.match(text, /仅文档层可用/)
  assert.match(text, /启用经文和注释/)
})

await t('显式配错主库时，kb_books 与默认 kb_search 明确报错而不是静默降级', async () => {
  await assert.rejects(() => shell.tools.get('kb_books').execute({}, {}), /配置的主库路径不存在/)
  await assert.rejects(() => shell.tools.get('kb_search').execute({ q: '安息日' }, {}), /找不到知识库数据库/)
})

shell.close()

if (installedStubs) fs.rmSync(NM, { recursive: true, force: true })

const summary = `\n结果：通过 ${pass} / 失败 ${fail}`
if (fail > 0) {
  process.stdout.write(`${summary}\n失败项：\n${failures.map((f) => `  - ${f}`).join('\n')}\n`)
} else {
  process.stdout.write(`${summary}\n`)
}
process.exit(fail === 0 ? 0 : 1)
