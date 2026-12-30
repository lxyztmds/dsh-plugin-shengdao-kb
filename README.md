# dsh-plugin-shengdao-kb

把**圣道知识库**接入 DeepSeek Harness：在 `ctx.tools` 上注册 7 个模型可见工具，
直接读取本地 `corpus.sqlite`（《SDA 圣经注释》66 卷、31,102 节和合本经文、57,529 条注释），
并把**文档层**（怀爱伦著作 5 本 / 安德烈圣经注释 67 篇 / 基本信仰二十八条 29 篇，共 101 篇）
作为 `data/docs.sqlite` 随插件一起发布。

> 两层的分发方式不同：**文档层随仓库装好即用**；**主库 `corpus.sqlite`（经文 + 注释，约 126.5MB）
> 不放进 git 历史，通过 [GitHub Release v1.2.0](https://github.com/lxyztmds/dsh-plugin-shengdao-kb/releases/tag/v1.2.0) 公开下载**。
> 没有下载主库时插件不会整体失效：文档工具照常可用，经文/注释工具会给出明确的配置指引。

- 无第三方运行时依赖，只用 Node 内置 `node:sqlite`
- 无常驻服务、无端口、无子进程
- 主库缺失或路径写错时，文档层继续可用；经文/注释工具明确报错，不把缺库伪装成「0 命中」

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
| `corpus.sqlite` | 经文 + 注释 + 交叉引用，合并 WAL 后的独立单文件，约 126.5MB | ✅ [GitHub Release v1.2.0](https://github.com/lxyztmds/dsh-plugin-shengdao-kb/releases/tag/v1.2.0)（不放进 git 树） |

主库已加载时把 `data/docs.sqlite` `ATTACH` 进来，文档检索读它；主库只提供经文与注释。
没有主库时，文档工具直接以只读方式打开自带 `data/docs.sqlite`。
`corpus.sqlite` 按以下顺序查找：

1. 配置项 `dbPath`（显式配置不存在时直接报错，不回退）
2. 环境变量 `SHENGDAO_KB_DB`
3. `<插件目录>/data/corpus.sqlite`
4. `<插件目录>/../data/corpus.sqlite`
5. `$DSH_HOME/shengdao-kb/kb/data/corpus.sqlite`（同一台机器上的共享知识库）
6. `<插件目录>/../../shengdao-kb/kb/data/corpus.sqlite`
7. `<插件目录>/../../圣经注释/kb/data/corpus.sqlite`（旧布局，兼容用）

### 缺少主库时会怎样

- `kb_docs`、`kb_doc`、`kb_search(scope="docs")` 始终只需自带的 `data/docs.sqlite`。
- 未配置主库且自动查找不到时，`kb_search` 默认的 `scope=all` 只检索文档层，并在结果的
  `warnings` 里说明「经文与注释未参与」，不会把它报成三库总命中。
- `kb_books` / `kb_verse` / `kb_chapter`、`kb_search(scope="bible"|"commentary")` 会抛出
  `SHENGDAO_KB_MAIN_MISSING`，提示 `corpus.sqlite` 是可选主库并给出配置方法。
- `kb_stats` 在无主库时返回 `mainAvailable: false`，文档计数照常；`books` 等主库字段是
  `null`（未获取），不是 0。
- 显式写了 `dbPath` 但文件不存在时，`kb_search(scope=all)` 和经文工具直接报错，不静默降级到
  只搜文档；文档工具仍可用，`kb_stats` 会显示配置错误。这样写错的路径不会被悄悄忽略。

## 安装

### 从 GitHub 安装（另一台 DSH）

1. 在 DSH 的插件安装入口填入本仓库地址
   `https://github.com/lxyztmds/dsh-plugin-shengdao-kb`，按界面提示安装并重启 DSH。
2. 安装完成后**先验证文档层**：
   - `kb_stats()` 应返回 `mainAvailable: false`、`docs: 101`，或者主库已找到时 `mainAvailable: true`；
   - `kb_docs()` 应列出 101 篇文档，`kb_doc(1)` 能读到分节正文；
   - `kb_search({ q: '安息日', scope: 'docs' })` 应有文档命中。
3. 启用经文与注释：从公开 Release 下载主库（已有本机知识库也可直接复用本地文件）：
   - 主库：[corpus.sqlite](https://github.com/lxyztmds/dsh-plugin-shengdao-kb/releases/download/v1.2.0/corpus.sqlite)
     （126,517,248 字节，约 126.5MB）
   - 校验：[SHA256SUMS.txt](https://github.com/lxyztmds/dsh-plugin-shengdao-kb/releases/download/v1.2.0/SHA256SUMS.txt)

     ```text
     d695ae97819c589f8f0a13583e88e1a04678c8091164e64a0ba0c10d32fcd750  corpus.sqlite
     ```

     下载后用 `Get-FileHash .\corpus.sqlite -Algorithm SHA256`（Windows）或
     `sha256sum corpus.sqlite`（Linux/macOS）核对。该文件由 SQLite 在线备份导出并合并 WAL，
     是可直接读取的独立单文件，不需要附带 `-wal` / `-shm`。

   下载后任选一种方式让插件找到它：
   - **放到插件目录**：`<插件安装目录>/data/corpus.sqlite`（自动查找顺序第 3 项）；
   - **环境变量**：启动 DSH 前设置 `SHENGDAO_KB_DB` 为该文件的绝对路径；
   - **profile 配置**：在 profile 的 `cordis.patch.yml` 里给插件行补上绝对路径：

     ```yaml
     - id: shengdao-kb
       config:
         dbPath: D:/path/to/corpus.sqlite
         maxOutputChars: 30000
       disabled: false
     ```

   改完重启 DSH。若另一台 DSH 与知识库在同一台机器、`DSH_HOME` 相同且沿用
   `$DSH_HOME/shengdao-kb/kb/data/corpus.sqlite` 的布局，会自动找到，无需再写配置。
4. 再调用 `kb_stats()`：`mainAvailable` 应为 `true`，`kb_verse('创世记', 1, 1)` 应返回正文和注释。
   也可在插件目录运行 `npm run doctor` 查看「文档层 / 主库」各自是否就绪。

> 主库放在 GitHub Release 资产中而不是 git 提交里：126.5MB 超过 GitHub 普通单文件 100MB 限制，
> Release 资产可以完整分发且不会膨胀仓库历史。注释、怀爱伦著作等语料不在代码的 MIT 授权范围内，
> 使用时仍须遵守原权利人的授权范围。

### 本地目录安装（开发）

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
| `dbPath` | `''` | 主库 `corpus.sqlite`（经文/注释）的绝对路径。留空则按上面的顺序自动查找；不会下载主库。 |
| `maxOutputChars` | `30000` | 单次工具调用返回给模型的最大字符数 |

## 自测

```bash
npm test         # 干净克隆自测：只用仓库自带的 docs.sqlite，不要求有主库
npm run test:full # 有 corpus.sqlite 时的完整集成自测（真实经文、注释、三库轮转等）
npm run doctor   # 安装环境自检：分别报告文档层与主库是否就绪
```

测试会临时把 `test/stubs` 里的 `@deepseek-ai/*` 桩装到 `node_modules/`，跑完立即删除，
不污染安装。`npm test` 覆盖：无主库时的 `kb_docs` / `kb_doc` / `kb_search(scope=docs)`、
`scope=all` 的文档层降级与警告、经文工具的可操作报错、`kb_stats` 的未获取字段、7 个工具的
注册及配置错误路径。`npm run test:full` 另外覆盖真实主库的分词/多词/引用解析、三库轮转、
offset 翻页、经节直返与所有工具渲染；主库查找不到时会失败，这是预期行为。

## 目录

```
lib/kb.js            查询层（node:sqlite，零 DSH 依赖）
lib/format.js        输出 schema + 模型可见文本渲染
lib/index.js         Cordis 插件：Config + apply + 7 个工具注册
data/docs.sqlite     随插件发布的文档层库
scripts/build-docs.mjs  由 docs.jsonl 重建 data/docs.sqlite
scripts/doctor.mjs   安装后自检（文档层 / 主库）
docs/SPEC.md         数据库结构与字段契约
docs/REBUILD.md      知识库重建流程（ingest → build_db → build-docs → selftest）
cordis.patch.yml     bundle 补丁层
test/docs-only.mjs   无主库的干净克隆自测（npm test）
test/selftest.mjs    完整主库集成自测（npm run test:full）
```

## 已知限制

- 检索是字面匹配，不做同义/分词扩展；2 字查询最容易命中，输入越长越可能 0 命中。
- 交叉引用只覆盖源数据里用 `@经节@` 显式标注的部分（约 21.4%），其余裸引用是正文文本。
- 源语料里同一 `@经节@` 标注常被重复入库（全库 2264 组），查询层返回前按原文去重。
- `约翰福音 7:53` 在源语料里缺失，属数据层事实，插件不补造。
- `docs.sqlite` 与主库的文档表若版本不一致，文档层以 `docs.sqlite` 为准。
- 从公开仓库安装但未额外配置 `corpus.sqlite` 时，只包含文档层能力；经文与注释工具会给出
  缺少主库的指引，不会联网下载数据。
- 若两台机器使用各自的 `DSH_HOME`，自动查找不会跨机器生效；需复制主库并设置 `dbPath` 或
  `SHENGDAO_KB_DB`。

## 版权

`corpus.sqlite` 含《SDA 圣经注释》中文全文与怀爱伦著作，仅供个人查经学习。
本仓库通过 GitHub Release 公开提供该主库，但语料本身不因此转为 MIT 授权；再分发前请确认你对相应语料的权利。
随仓库发布的 `data/docs.sqlite` 同样仅供个人查经学习，不因代码的 MIT 授权而改变其语料权利归属。
