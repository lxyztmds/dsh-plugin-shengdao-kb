#!/usr/bin/env node
/**
 * build-docs.mjs — 由 docs.jsonl 生成插件自带的文档层库 data/docs.sqlite。
 *
 * 文档层（怀爱伦著作 / 安德烈圣经注释 / 基本信仰二十八条）随插件发布，
 * 经文与注释仍读本地 corpus.sqlite；插件启动时把 docs.sqlite ATTACH 进来。
 *
 * 用法：node scripts/build-docs.mjs [源 docs.jsonl]
 * 默认源：../data/docs.jsonl（知识库构建产物）
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkFts } from '../lib/kb.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN = path.dirname(HERE)
const OUT = path.join(PLUGIN, 'data', 'docs.sqlite')
const CANDIDATES = [
  process.argv[2],
  path.join(PLUGIN, '..', '..', 'shengdao-kb', 'kb', 'data', 'docs.jsonl'),
  path.join(PLUGIN, '..', 'data', 'docs.jsonl'),
].filter(Boolean)
const SRC = CANDIDATES.find((p) => fs.existsSync(p)) ?? CANDIDATES[0]

if (!fs.existsSync(SRC)) {
  console.error(`找不到 ${SRC}；请传入 docs.jsonl 的路径。`)
  process.exit(1)
}

const { DatabaseSync } = await import('node:sqlite')
fs.mkdirSync(path.dirname(OUT), { recursive: true })
for (const suf of ['', '-wal', '-shm']) fs.rmSync(OUT + suf, { force: true })

const docs = fs.readFileSync(SRC, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const db = new DatabaseSync(OUT)
db.exec(`
PRAGMA journal_mode=WAL;
PRAGMA synchronous=OFF;
CREATE TABLE docs(doc_id INTEGER PRIMARY KEY, corpus TEXT, path TEXT, title TEXT, sha256 TEXT, chars INTEGER);
CREATE TABLE doc_sections(section_id INTEGER PRIMARY KEY, doc_id INTEGER, ord INTEGER, heading TEXT, body TEXT);
CREATE VIRTUAL TABLE docs_fts USING fts5(body, title, tokenize="unicode61 remove_diacritics 0");
CREATE INDEX idx_sect_doc ON doc_sections(doc_id);
`)

const insDoc = db.prepare('INSERT INTO docs(corpus,path,title,sha256,chars) VALUES(?,?,?,?,?)')
const insSec = db.prepare('INSERT INTO doc_sections(section_id,doc_id,ord,heading,body) VALUES(?,?,?,?,?)')
const insFts = db.prepare('INSERT INTO docs_fts(rowid,body,title) VALUES(?,?,?)')
let sid = 0
db.exec('BEGIN')
for (const d of docs) {
  const r = insDoc.run(d.corpus, d.path, d.title, d.sha256, d.chars)
  const did = Number(r.lastInsertRowid)
  for (const [i, s] of (d.sections ?? []).entries()) {
    sid += 1
    insSec.run(sid, did, i, s.heading ?? '', s.body ?? '')
    insFts.run(sid, mkFts((s.heading ?? '') + '\n' + (s.body ?? '')), mkFts(s.heading ?? ''))
  }
}
db.exec('COMMIT')
db.exec("INSERT INTO docs_fts(docs_fts) VALUES('optimize')")
db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
const stats = {
  docs: db.prepare('SELECT count(*) AS c FROM docs').get().c,
  sections: db.prepare('SELECT count(*) AS c FROM doc_sections').get().c,
  mb: Math.round(fs.statSync(OUT).size / 1048576 * 10) / 10,
}
db.close()
console.log(JSON.stringify({ out: OUT, ...stats }))
