# CHANGELOG

## 1.2.0

- 修复从 GitHub 安装后因缺少主库 `corpus.sqlite` 导致**所有**工具都不可用的问题：
  文档层改为独立可打开的连接，`kb_docs` / `kb_doc` / `kb_search(scope=docs)` 在干净克隆中即可工作。
- 没有主库时，`kb_search(scope=all)` 仅检索自带文档层并返回 `warnings`；`kb_books` /
  `kb_verse` / `kb_chapter` 及经文/注释检索抛出带配置指引的 `SHENGDAO_KB_MAIN_MISSING`。
- `kb_stats` 支持仅文档层模式：`mainAvailable: false`，主库计数返回 `null` 而非 0，并指出
  缺少的是可选主库 `corpus.sqlite`。
- 主库自动查找新增 `$DSH_HOME/shengdao-kb/kb/data/corpus.sqlite`，同机另一个 DSH 安装可直接
  复用已有本地知识库；显式配置了错误 `dbPath` 时仍直接报错，不静默回退。
- 新增 `npm test`（无需主库的干净克隆自测）、`npm run test:full`（完整主库集成自测）和
  `npm run doctor`（安装场景自检）；README 给出远程安装与主库配置步骤。
- 打包白名单从整个 `data/` 收窄为 `data/docs.sqlite`，防止本机的 `corpus.sqlite` 或
  SQLite `-wal/-shm` 临时文件被误装进发布包。
- 主库 `corpus.sqlite` 以公开 GitHub Release 资产分发（不进入 git 树）：由本机库合并 WAL 后导出
  独立单文件，README 提供下载地址、SHA-256 和三种配置方式。

## 1.1.2

- `kb_search` 默认 `limit` 30 → 60（三库各 20 条，约 5,000 字符 / 3,100 token）；上限仍 100，扫读可传 8–30。

## 1.1.1

- `kb_search` 默认 `limit` 8 → 30（三库各 10 条，约 2,400 字符）；上限仍为 100，扫读可显式传 8。
- README 的 30 条示例与说明同步。

## 1.1.0

检索层的三处修复，加上文档层随插件发布。

### 检索合并
- `kb_search(scope=all)` 改为**按名次轮转**合并三库（经文→注释→文档→…），
  修复「经文命中一多，注释层和文档层永远看不到」的问题。
- 结果新增 `counts`（分库命中数）与 `hint`（剩余条数/翻页提示）。
- `limit` 上限 30 → 100，新增 `offset` 翻页。

### 查询语义
- 多词查询（空格/顿号/逗号分隔）改为 **AND**；单词仍是精确子串短语。
- 纯经节引用（`诗139:13`）直接返回该节，不再做全文匹配；
  章级引用（`诗139`）返回提示，引导使用 `kb_chapter`。
- 文档层查询失败不再静默吞掉，写入 `warnings`。

### 数据与工程
- 文档层打包为 `data/docs.sqlite`（101 篇 / 1,983 节），启动时 ATTACH；
  主库只负责经文与注释。新增 `scripts/build-docs.mjs`。
- 自测从 27 项扩到 31 项，覆盖轮转、翻页、AND、经节直返与文档层三份语料。

## 1.0.0

首个版本：7 个工具，读本地 `corpus.sqlite`。
