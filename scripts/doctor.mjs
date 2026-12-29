#!/usr/bin/env node
/**
 * 安装后自检：区分「自带文档层可用」和「主库已加载」两件事。
 *
 * 用法：npm run doctor
 * 退出码：文档层可用即 0；连自带文档层都打不开则 1。
 */
import { createKb } from '../lib/kb.js'

const kb = createKb()
try {
  const s = await kb.stats()
  const docsReady = Number.isInteger(s.docs) && s.docs > 0
  console.log('圣道知识库安装自检')
  console.log(`文档层：${docsReady ? `可用（${s.docs} 篇 / ${s.sections} 节）` : '不可用'}`)
  console.log(`文档库：${s.docsDbPath ?? '(未打开)'}`)
  if (s.mainAvailable) {
    console.log(`主库：已加载（${s.books} 卷 / ${s.verses} 节 / ${s.commentaryEntries} 条注释）`)
    console.log(`主库文件：${s.dbPath}`)
    console.log('结论：全部工具可用。')
  } else {
    console.log('主库：未加载')
    console.log('结论：文档工具可用；kb_books / kb_verse / kb_chapter 以及经文、注释检索需要主库 corpus.sqlite。')
    console.log(s.warning)
  }
  if (!docsReady) process.exitCode = 1
} catch (e) {
  console.error(`圣道知识库安装自检失败：${e.message}`)
  process.exitCode = 1
} finally {
  kb.close()
}
