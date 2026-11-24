# dsh-plugin-shengdao-kb

把**圣道知识库**接入 DeepSeek Harness：在 `ctx.tools` 上注册 7 个模型可见工具，
直接读取本地 `corpus.sqlite`（《SDA 圣经注释》66 卷、31,102 节和合本经文、57,529 条注释），
并把**文档层**（怀爱伦著作 5 本 / 安德烈圣经注释 67 篇 / 基本信仰二十八条 29 篇，共 101 篇）
作为 `data/docs.sqlite` 随插件一起发布。

- 无第三方运行时依赖，只用 Node 内置 `node:sqlite`
- 无常驻服务、无端口、无子进程
- 数据库缺失或路径写错时给出可操作的报错，不会静默降级

## 工具

| 工具 | 用途 |
|---|---|
| `kb_verse(book, ch, v)` | 某节的**和合本经文 + 全部注释（按词条分条）+ 交叉引用 + 所引著作 + 原书页码**（查经首选） |
| `kb_search(q, scope, limit, offset)` | 三库检索；`scope` = `all` / `bible` / `commentary` / `docs` |
| `kb_chapter(book, ch, with_commentary)` | 整章经文与逐节注释 |
| `kb_books()` | 66 卷清单（卷名、章数、节数、有注释节数） |
| `kb_docs(q, corpus, limit)` | 文档层列表（`corpus` = `egw` / `andrews` / `beliefs`） |
| `kb_doc(id)` | 读一篇文档的分节全文 |
| `kb_stats()` | 规模与数据边界 |

所有返回都带出处（`SDA圣经注释·诗篇 139:13`），模型引用时可直接标注。

## 检索逻辑

### 入库与查询：单字分词 + 短语

SQLite 的 `trigram` 分词器**无法匹配少于 3 个字符的查询**，而中文高频词大量是 2 字
（安息、创造、诗篇、称义）。本插件沿用知识库已验证的方案：入库时把每个汉字两侧插空格，
使「一字一 token」；查询时整串作为**短语**提交，语义等价于子串包含。1 字、2 字、多字
查询全部可用。底层仍是字面匹配，不做同义或分词扩展。

### 三库合并：按名次轮转，而不是先拼后截

`scope=all` 会对 `verses_fts` / `commentary_fts` / `docs_fts` 各查一次，各自按 bm25 排序，
然后**按名次轮转**合并：经文①→注释①→文档①→经文②→……，直到凑满 `limit`。

旧版是 `[...经文, ...注释, ...文档].slice(0, limit)`——经文命中一多就把另外两层的名额
整体挤掉（「安息日」有 135 经文 / 389 注释 / 248 文档，旧版永远只返回经文）。现在
默认 `limit=60` 时查「安息日」返回 20 经文 + 20 注释 + 20 文档（约 5,000 字符），且结果里带分库计数：

```text
检索「安息日」范围=全部  共 772 条命中（经文 135 / 注释 389 / 文档 248），本页 60 条：
```

### 多词、经节、翻页

- **多词 AND**：`安息日 创造` / `安息日、创造` 会拆成两个短语做 AND（旧的实现把空格
  并进同一个短语，只匹配正文里连写的「安息日安息」）。
- **经节直返**：`诗139:13` / `约3:16` 这类纯经节引用不再丢进全文索引（旧版会命中
  「传道书 11:5 因为正文含 `诗139:13-17`」这种噪声），而是直接返回该节经文与注释条数；
  章级引用（`诗139`）给出提示，引导去用 `kb_chapter`。
- **翻页与批量**：`offset` 按合并后的名次窗口推进；`limit` 默认 60、上限 100，只想扫一眼可传 `8`–`30`。
- **文档层异常不静默**：`docs_fts` 查询失败会写进结果的 `warnings`，而不是假装「没有命中」。

## 数据布局

| 文件 | 来源 | 是否随仓库发布 |
|---|---|---|
| `data/docs.sqlite` | 由 `docs.jsonl` 生成（`npm run build:docs`），101 篇 / 1,983 节 / 约 48MB | ✅ 随仓库 |
| `corpus.sqlite` | 经文 + 注释 + 交叉引用，约 134MB | ❌ 需自备（见下） |

插件启动时把 `data/docs.sqlite` `ATTACH` 进来，文档检索读它；主库只提供经文与注释。
`corpus.sqlite` 按以下顺序查找：

1. 配置项 `dbPath`（显式配置不存在时直接报错，不回退）
2. 环境变量 `SHENGDAO_KB_DB`
3. `<插件目录>/data/corpus.sqlite`
4. `<插件目录>/../data/corpus.sqlite`
5. `<插件目录>/../../shengdao-kb/kb/data/corpus.sqlite`
6. `<插件目录>/../../圣经注释/kb/data/corpus.sqlite`（旧布局，兼容用）

## 安装（本地插件）

1. 在 profile 的 `package.json` 里加一条依赖（`file:` 指向本目录）：

   ```json
   "dsh-plugin-shengdao-kb": "file:D:/path/to/dsh-plugin-shengdao-kb"
   ```

2. 把它加进同文件 `dsh.profile.bundles` 数组：

   ```json
   "dsh-plugin-shengdao-kb",
   ```

3. 在 profile 目录执行 `pnpm install`，然后重启 DSH。

## 配置

| 字段 | 默认 | 说明 |
|---|---|---|
| `dbPath` | `''` | `corpus.sqlite` 绝对路径。留空则按上面的顺序自动查找。 |
| `maxOutputChars` | `30000` | 单次工具调用返回给模型的最大字符数 |

## 自测

```bash
npm test        # 等价于 node test/selftest.mjs
```

脚本会临时把 `test/stubs` 里的 `@deepseek-ai/*` 桩装到 `node_modules/`，跑完立即删除，
不污染安装。覆盖：分词/多词/引用解析、三库轮转、offset 翻页、经节直返、7 个工具的
注册与 `execute`/`render`、非法参数与数据库缺失路径。

## 目录

```
lib/kb.js            查询层（node:sqlite，零 DSH 依赖）
lib/format.js        输出 schema + 模型可见文本渲染
lib/index.js         Cordis 插件：Config + apply + 7 个工具注册
data/docs.sqlite     随插件发布的文档层库
scripts/build-docs.mjs  由 docs.jsonl 重建 data/docs.sqlite
docs/SPEC.md         数据库结构与字段契约
docs/REBUILD.md      知识库重建流程（ingest → build_db → build-docs → selftest）
cordis.patch.yml     bundle 补丁层
test/selftest.mjs    单进程自测
```

## 已知限制

- 检索是字面匹配，不做同义/分词扩展；2 字查询最容易命中，输入越长越可能 0 命中。
- 交叉引用只覆盖源数据里用 `@经节@` 显式标注的部分（约 21.4%），其余裸引用是正文文本。
- 源语料里同一 `@经节@` 标注常被重复入库（全库 2264 组），查询层返回前按原文去重。
- `约翰福音 7:53` 在源语料里缺失，属数据层事实，插件不补造。
- `docs.sqlite` 与主库的文档表若版本不一致，文档层以 `docs.sqlite` 为准。

## 版权

`corpus.sqlite` 含《SDA 圣经注释》中文全文与怀爱伦著作，仅供个人查经学习；
**不要把这个库推到公开仓库**。`data/docs.sqlite` 同理，若要公开仓库，请先确认授权。
