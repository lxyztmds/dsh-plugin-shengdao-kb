# 圣道知识库 · 实施契约 (SPEC)

> 本文件是唯一权威契约。所有构建脚本、Web UI、测试都必须严格遵守本文件定义的数据结构与 API。
> 修改契约必须先由 Lead 更新本文件，并在变更记录里写明。

## 1. 语料范围（四份）

| 代号 | 语料 | 位置 | 格式 | 规模 |
|---|---|---|---|---|
| `bible` | SDA 圣经注释（含和合本经文） | `kb/../旧约/*.md`、`kb/../新约/*.md`（即 `圣经注释/` 根） | 结构化 Markdown | 66 卷 / 1189 章 / 31,102 节 / 约 790 万字 |
| `egw` | 怀爱伦著作 | `kb/../../怀爱伦著作/历代斗争丛书 (5)/*.md` | Markdown 文档 | 5 本 / 约 5.5MB |
| `andrews` | 安德烈圣经注释（sdabible.org 抓取） | `kb/../../安德烈圣经注释/*.md` | Markdown 文档（`# 卷名` + `## 章节标题`） | 67 篇 / 1,119 分节 / 约 258 万字 |
| `beliefs` | 基本信仰二十八条（桌面 PDF 转 md） | `kb/../../基本信仰二十八条/*.md` | Markdown 文档（`# 章名` + `## 小标题`） | 29 篇（28 章 + 前言）/ 579 分节 / 约 33 万字 |
| ~~`study`~~ | ~~经文与学习~~ | — | — | **已于 2026-11-10 按用户要求移出文档层**；代码保留 `--corpora study` 可重新纳入 |

**源文件一律只读，任何脚本不得修改语料原文。**

`study` 语料排除规则（必须在代码中实现并记录被排除数量）：
- 跳过任何路径段为 `node_modules`、`.git`、`.obsidian`、`.trash` 的目录
- 跳过 `.ts` `.js` `.map` `.json` `.html` `.css` `.sh` `.ps1` 等代码/资源文件（只取上表三种扩展名）
- 跳过以 `~$` 开头的 Office 临时文件
- 跳过解压后正文 `< 100` 字符的文件

## 2. 中间产物（构建流水线）

```
build/parse_bible.py   → data/books.json, data/verses.jsonl     (Lead)
build/ingest_docs.py   → data/docs.jsonl                        (ingest-docs)
build/build_db.py      → data/corpus.sqlite                     (Lead)
build/verify.py        → tests/验证报告.md                       (qa-verify)
```

所有文件 **UTF-8 无 BOM**，JSON 用 `ensure_ascii=False`，JSONL 每行一个对象。

### 2.1 `data/books.json`

```json
[
  {
    "name": "创世记",
    "testament": "旧约",
    "ord": 1,
    "chapter_count": 50,
    "verse_count": 1533,
    "commentary_count": 982,
    "intro": "一、书名\n本书名……",
    "source": "旧约/创世记.md"
  }
]
```
- `ord`：正典顺序 1–66
- `intro`：`## 概论` 全文，**需去硬换行**（原文按约 48 字硬折行，拼接时：若上一行末尾不是句末标点且下一行不以 `（一）`/`一、`/`1.` 等序号开头，则直接连接，不插入空格）
- `verse_count`：该卷节标记总数
- `commentary_count`：该卷有注释的节数

### 2.2 `data/verses.jsonl`

每行一节，包含该节的经文、注释、交叉引用：

```json
{
  "book": "创世记",
  "ch": 1,
  "v": 1,
  "text": "起初，上帝创造天地。",
  "commentary": [
    {"lemma": "起初", "body": "希伯来语是……"},
    {"lemma": "", "body": "这是一个续段，没有词条。"}
  ],
  "xrefs": [
    {"raw": "赛45:18", "book": "以赛亚书", "ch": 45, "v": "18", "kind": "verse"}
  ],
  "work_refs": [
    {"raw": "《历》第一章", "abb": "历", "title": "历代愿望", "kind": "egw", "chapter_ref": "第一章"}
  ],
  "cited_titles": ["犹太教百科全书", "十二使徒遗训"],
  "page_refs": [22, 987]
}
```

字段规则：

- `lemma`：注释段开头的**词条**。判定：行内第一个 `。` 的位置 ≤ 12 且该前缀不含句读，则前缀为 lemma，其余为 body；否则 `lemma: ""`，整行为 body。
  - lemma 末尾不带 `。`
  - 示例：`默示。俄巴底亚没有说明……` → lemma=`默示`，body=`俄巴底亚没有说明……`
  - 示例：`这个短语经常用来描述恶人的最终命运……` → lemma=``，body 为整行（这是上一词条的续段）
- 一条注释如果是**折行产生的续段**，应与上一段合并而不是新开一段：若该行不以 lemma 模式开头，且上一段末尾也没有句末标点，则直接并入上一段 body。
- `text`：`**C:V**` 之后的经文原文，去掉首尾空白。若为空字符串则说明该节无经文（记为 `""`）。
- `commentary` 可为空数组 `[]`（该节无注释）。
- `xrefs`：解析文中 `@……@` 标记。去掉 `@` 后需解析「书简称 + 章:节」。规则见 §3。
  - 一个 `@诗8:4；59:5@` 需展开成**两条** xref（后续章:节沿用前一本书）。
  - `@俄19@` 只有章没有节 → `ch:19, v:"", kind:"chapter"`。
  - 无法解析的标记：`book` 保留原文、`ch`/`v` 置 `null`、`kind:"unresolved"`，**不得丢弃 raw**。
- `work_refs`：解析文中 `《X》`，X 为**已知缩写体系**中的著作（怀爱伦著作 / 古典参考著作）。
  - 圣经书名（如 `《创世记》`）不算 work_ref。
  - **未知的 `《…》` 不是缩写引用**，而是行文中引用的书名（如《犹太教百科全书》《十二使徒遗训》），
    收进 `cited_titles`（字符串数组，去重），**不得**塞进 `work_refs`，否则会污染交叉引用。
- `page_refs`：文中 `第NN页` 与 `第NN-NN页` 的数字（取起始页），整数数组，去重升序。

### 2.3 `data/docs.jsonl`

每行一个文档（`egw` / `andrews` / `study` 语料）：

```json
{
  "corpus": "egw",
  "path": "怀爱伦著作/历代斗争丛书 (5)/善恶之争 GC.md",
  "title": "善恶之争",
  "sha256": "…",
  "chars": 430092,
  "sections": [
    {"heading": "第01章 世界命运的预言", "body": "……"},
    {"heading": "", "body": "无标题的开头段落……"}
  ]
}
```

- `egw`：`# 书名 缩写` 为 title（去掉末尾缩写）；`## xxx` 为 section 分界；`## 概论`/`## 前言` 保留为 heading。
- `study`：md 按标题切；docx 用 python-docx 抽段落，标题样式段落作 heading；纯文本整篇一个 section。
- `chars` = 所有 section body 字符数之和（**不含** heading 与元数据行）。
- 同一文件内容 `sha256` 重复时**只保留第一条**（去重）。

## 3. 经节引用解析 `@…@`

书简称 → 全名映射（**必须按最长前缀匹配**，注意「约壹/约贰/约叁」优先于「约」，「彼前/彼后」优先于「彼」，「帖前/帖后」「提前/提后」同理）：

```
创=创世记 出=出埃及记 利=利未记 民=民数记 申=申命记 书=约书亚记 士=士师记 得=路得记
撒上=撒母耳记上 撒下=撒母耳记下 王上=列王纪上 王下=列王纪下 代上=历代志上 代下=历代志下
拉=以斯拉记 尼=尼希米记 斯=以斯帖记 伯=约伯记 诗=诗篇 箴=箴言 传=传道书 歌=雅歌
赛=以赛亚书 耶=耶利米书 哀=耶利米哀歌 结=以西结书 但=但以理书 何=何西阿书 珥=约珥书
摩=阿摩司书 俄=俄巴底亚书 拿=约拿书 弥=弥迦书 鸿=那鸿书 哈=哈巴谷书 番=西番雅书
该=哈该书 亚=撒迦利亚书 玛=玛拉基书
太=马太福音 可=马可福音 路=路加福音 约=约翰福音 徒=使徒行传 罗=罗马书
林前=哥林多前书 林后=哥林多后书 加=加拉太书 弗=以弗所书 腓=腓立比书 西=歌罗西书
帖前=帖撒罗尼迦前书 帖后=帖撒罗尼迦后书 提前=提摩太前书 提后=提摩太后书 多=提多书
门=腓利门书 来=希伯来书 雅=雅各书 彼前=彼得前书 彼后=彼得后书
约壹=约翰一书 约贰=约翰二书 约叁=约翰三书 犹=犹大书 启=启示录
```

引用体格式（`；` `,` 为全/半角分隔符，需两种都接受）：
- `书C:V`、`书C:V-V2`、`书C:V,V2`、`书C`、`书C1:V1；C2:V2`（后续段省略书名）

## 4. 著作引用 `《X》`

三类，通过 `kind` 区分：`bible`（圣经书名，不入 work_refs）、`egw`（怀爱伦著作）、`other`（古典/参考著作）。

**未知的 `《…》` 不是缩写引用**，一律进 `cited_titles`，**不产生 `kind:"unknown"` 的 work_ref**
（早期版本曾保留 unknown，实测会把《犹太教百科全书》《十二使徒遗训》等行文书名误当交叉引用，
已在 v2 改为分离存储）。待确认的缩写清单导出到 `kb/data/work_refs_review.csv` 供人工补充映射。

已知映射（高置信，其余一律 `kind:"unknown"` 保留原缩写，**不得猜测**）：

EGW：`祖知`=先祖与先知 / `知君`=先知与君王 / `历`=历代愿望 / `善`=善恶之争 / `述`=使徒行述 / `证`=证言 / `教`=教育论 / `服`=服务真诠 / `喜`=喜乐的泉源 / `福山`=福山宝训 / `早`=早期著作 / `传证`=给传道人的证言 / `教勉`=教育勉言 / `怀传`=怀爱伦传 / `布`=布道论

OTHER：`他勒目`=Talmud / `塔木德`=Talmud / `米示孥`=Mishnah / `犹太掌故`=Josephus Antiquities / `犹太战记`=Josephus Wars / `前尼西亚时期的教父`=Ante-Nicene Fathers / `教会史`=Eusebius Church History

`chapter_ref`：`《X》` 后紧跟的中文数字章节（如 `第一章`、`第十、七十九章`、`导言`、`第二十四章`），取原文，不解析。
另：`《历》第十、七十九章` 这类多重章节，`chapter_ref` 保留整串。

## 5. SQLite 结构 `data/corpus.sqlite`

```sql
-- 结构化经文层
CREATE TABLE books(
  book_id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, testament TEXT,
  ord INTEGER, chapter_count INTEGER, verse_count INTEGER,
  commentary_count INTEGER, intro TEXT, source TEXT);
CREATE TABLE chapters(
  book_id INTEGER, ch INTEGER, verse_count INTEGER, commentary_count INTEGER,
  PRIMARY KEY(book_id, ch));
CREATE TABLE verses(
  verse_id INTEGER PRIMARY KEY, book_id INTEGER, ch INTEGER, v INTEGER,
  text TEXT, idx TEXT);            -- idx = '创世记 1:1' 便于展示
CREATE TABLE commentary(
  com_id INTEGER PRIMARY KEY, verse_id INTEGER, seq INTEGER,
  lemma TEXT, body TEXT);
CREATE TABLE xrefs(
  xref_id INTEGER PRIMARY KEY, verse_id INTEGER, raw TEXT,
  target_book TEXT, target_ch INTEGER, target_v TEXT, kind TEXT);
CREATE TABLE work_refs(
  ref_id INTEGER PRIMARY KEY, verse_id INTEGER, raw TEXT, abb TEXT,
  title TEXT, kind TEXT, chapter_ref TEXT);
CREATE TABLE page_refs(verse_id INTEGER, page INTEGER);
CREATE TABLE cited_titles(ct_id INTEGER PRIMARY KEY, verse_id INTEGER, title TEXT);

-- 文档层
CREATE TABLE docs(
  doc_id INTEGER PRIMARY KEY, corpus TEXT, path TEXT, title TEXT,
  sha256 TEXT, chars INTEGER);
CREATE TABLE doc_sections(
  section_id INTEGER PRIMARY KEY, doc_id INTEGER, ord INTEGER,
  heading TEXT, body TEXT);

-- 检索层（关键：中文单字分词 + 短语查询，见 §6）
CREATE VIRTUAL TABLE verses_fts   USING fts5(idx UNINDEXED, body, tokenize="unicode61 remove_diacritics 0");
CREATE VIRTUAL TABLE commentary_fts USING fts5(body, lemma, tokenize="unicode61 remove_diacritics 0");
CREATE VIRTUAL TABLE docs_fts     USING fts5(body, title, tokenize="unicode61 remove_diacritics 0");

CREATE INDEX idx_verses_bcv ON verses(book_id, ch, v);
CREATE INDEX idx_com_verse  ON commentary(verse_id);
CREATE INDEX idx_xref_v     ON xrefs(verse_id);
```

FTS 表写入的是 **单字分词后的文本**（CJK 字符两侧加空格），`rowid` 必须等于对应主表 id。

## 6. 中文检索策略（已验证）

- **不使用 trigram**：SQLite trigram 无法匹配 2 字查询（`安息`/`诗篇`/`创造` 全部返回 0）。
- **采用单字分词**：把每个 CJK 字符两侧插入空格后写入 FTS5（`unicode61` 分词器），使每个汉字成为独立 token。
- **查询**：把查询串同样按单字拆开，用 FTS5 短语查询 `"安 息 日"`，语义等价于「子串包含」。
  - Python 侧提供 `mk_fts(text)` 与 `mk_query(q)` 两个函数，必须共用，保证一致。
- 排序用 `bm25()`，并支持按范围过滤（`bible`/`commentary`/`docs`）。
- `mk_fts()` / `mk_query()` 实现在共享模块 **`kb/kbtext.py`**，`build_db.py` 与 `serve.py` 必须
  同时 import 它，**禁止各自复制一份**（否则入库与查询的分词规则会漂移）。

## 7. HTTP API 契约（`serve.py`，默认 `127.0.0.1:8899`）

全部 `GET`，返回 `application/json; charset=utf-8`。中文参数用 URL 编码。

| 端点 | 参数 | 返回 |
|---|---|---|
| `/api/health` | — | `{"ok":true,"counts":{"books":66,"chapters":1189,"verses":31102,"commentary_entries":0,"docs":0,…}}` |
| `/api/books` | — | `{"books":[{"name","testament","ord","chapter_count","verse_count","commentary_count"}]}` |
| `/api/book` | `name` | `{"book":{...},"intro":"…","chapters":[{"ch","verse_count","commentary_count"}]}` |
| `/api/chapter` | `book`,`ch`,`with_commentary`(默认1) | `{"book","ch","verses":[{"v","text","n_commentary","commentary":[{"lemma","body"}],"lemmas":[…],"xrefs":[…],"work_refs":[…],"page_refs":[…]}],"nav":{"prev":{"book","ch"},"next":{"book","ch"}}}` |
| `/api/verse` | `book`,`ch`,`v` | `{"verse":{...},"commentary":[{"lemma","body"}],"xrefs":[{"raw","target_book","target_ch","target_v","kind","resolved":true}],"work_refs":[…],"cited_titles":[…],"page_refs":[…],"nav":{"prev":{"ch","v"},"next":{"ch","v"}}}` |
| `/api/search` | `q`,`scope`(all/bible/commentary/docs)、`limit`(默认20)、`offset` | `{"total":N,"hits":[{…}],"ref":{"book","ch","v"}\|null,"scope","q"}` |
| `/api/docs` | `q`(可选，匹配标题/路径/**正文**)、`corpus`(可选)、`limit`、`offset` | `{"total":N,"docs":[{"doc_id","corpus","title","path","chars"}]}` |
| `/api/doc` | `id` | `{"doc":{...},"sections":[{"heading","body"}]}` |
| `/api/stats` | — | `{"books":66,"chapters":1189,"verses":31102,"commentary_entries":N,"xrefs":N,"work_refs":N,"docs":N,"sections":N}` |

**`snippet`** 要求：命中词前后各取约 40 字，命中词用 `<mark>…</mark>` 包裹；返回前必须做 HTML 转义（`<`/`>`/`&`/`"`），只允许 `<mark>` 标签出现。

**`scope` 语义**：
- `bible`：只查经文层 `verses_fts`
- `commentary`：只查注释层 `commentary_fts`
- `docs`：只查文档层 `docs_fts`
- `all`：三者合并，按 score 归一后排序

`resolved:true` = `target_book` 能映射到 `books` 表里的真实卷。

## 8. Web UI 要求（`web/`）

- **零构建**：纯 HTML/CSS/JS，无 npm、无打包。`serve.py` 直接托管 `web/`。
- 必须实现的四个视图：
  1. **卷-章导航**：左侧 66 卷目录（旧约/新约分组）→ 章号宫格 → 章节正文
  2. **章阅读**：每节显示经文（醒目）+ 注释（词条加粗、正文可读）；注释中的 `@经节@` 与 `《著作》` 渲染为可点击链接
  3. **检索**：搜索框、范围切换、命中高亮、分页
  4. **文档阅读**：`egw`/`study` 文档列表与正文
- 设计约束（用户审美要求高，禁止模板感）：
  - 中文正文字号 ≥ 16px，行高 ≥ 1.8，正文行宽 ≤ 42em
  - 注释正文用衬线字体（如 `Noto Serif SC`/`Source Han Serif`/系统宋体回退），界面控件用无衬线
  - 配色克制：米白/宣纸底色，单一强调色；**不要**紫渐变、霓虹、卡片阴影堆叠
  - 键盘可用：`/` 聚焦搜索、`j/k` 上下节、`←/→` 前后章
  - 深色模式跟随系统
- 不允许外链 CDN（离线可用）。

## 9. 验收标准

1. `python build/parse_bible.py` 输出 66 卷 / 31,102 节，`verse_count` 总和 = 31,102，且 `books.json` 每卷 `chapter_count` 与正典一致。
2. `python build/ingest_docs.py` 默认摄取 `egw` + `andrews` + `beliefs`，输出 `docs.jsonl` = 101 行 / 1,983 分节
   （怀爱伦著作 5 本 / 330 分节 + 安德烈圣经注释 67 篇 / 1,074 分节 + 基本信仰二十八条 29 篇 / 579 分节）。
   需要重新纳入「经文与学习」时用 `--corpora egw,andrews,study`（历史产物 study 305 篇；
   `研经日课/研经日课/` 镜像树中 273 份字节级重复按 sha256 去重是正确行为）。
   在线刷新文档层（不删库重建，规避 Windows 文件占用）：`python build/reload_docs.py`。
2. `python build/build_db.py` 生成 `data/corpus.sqlite`，可重复执行（幂等）。
3. `python build/verify.py` 通过：抽查已知经文原文（如 创1:1、诗139:13-14、约3:16、弗3:17-19）与语料逐字一致；检索「安息日」「因信称义」「但7:25」「诗139」均有合理结果。
4. `python serve.py` 启动后 `curl /api/health` 正常，四个视图可交互。
5. 检索「安息日的意义」「诗篇139」「 sinners 改宗」等中文查询无 0 结果异常。

## 10. 变更记录

| 日期 | 变更 | 变更人 |
|---|---|---|
| 2026-11-09 | 初版：语料/中间产物/SQLite/FTS/API/UI/验收 | Lead |