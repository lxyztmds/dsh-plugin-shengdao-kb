# 重建流程（知识库 → 插件数据）

本机布局（2026-11 迁移后）：

```text
D:\dsh-home\
├─ shengdao-kb\                        知识库（构建 + 数据）
│  ├─ sources\                         源文档：怀爱伦著作 / 安德烈圣经注释 / 基本信仰二十八条
│  ├─ kb\build\ingest_docs.py          扫描源文档 → docs.jsonl + docs_manifest.json
│  ├─ kb\build\build_db.py             装库 → corpus.sqlite（经文 + 注释 + 文档）
│  └─ kb\data\                          books.json / verses.jsonl / docs.jsonl / corpus.sqlite
└─ plugins-local\dsh-plugin-shengdao-kb\   插件（git 仓库）
   ├─ data\docs.sqlite                 文档层库（随插件发布）
   └─ scripts\build-docs.mjs             由 docs.jsonl 生成 data\docs.sqlite
```

## 依赖

| 用途 | 要求 |
|---|---|
| 摄取 / 装库 | Python 3.10+（`ingest_docs.py` 处理 `.docx` 时需要 python-docx） |
| 建文档层库 / 插件运行 | Node.js ≥ 22.5（用到内置 `node:sqlite`，无需 npm 依赖） |

## 全量重建（4 步）

```bat
cd /d D:\dsh-home\shengdao-kb
python kb\build\ingest_docs.py
python kb\build\build_db.py

cd /d D:\dsh-home\plugins-local\dsh-plugin-shengdao-kb
node scripts\build-docs.mjs
node test\selftest.mjs
```

1. **ingest_docs.py**：按 `--corpora`（默认 `egw,andrews,beliefs`）扫描 `sources/`，产出
   `kb/data/docs.jsonl` 与 `docs_manifest.json`（含总数自洽的排除/去重统计）。
2. **build_db.py**：读 `books.json` + `verses.jsonl` + `docs.jsonl`，**先删旧库及 `-wal/-shm`**
   再重建 `corpus.sqlite`，末尾写 `build_report.json`。
3. **build-docs.mjs**：把 `docs.jsonl` 装成插件自带的 `data/docs.sqlite`（101 篇 / 1,983 节）。
4. **selftest**：31 项断言，含三库轮转、翻页、经节直返、文档层三份语料。

改完**重启 DSH** 才生效（插件在启动时加载模块并打开数据库）。

## 常见子场景

| 场景 | 命令 |
|---|---|
| 只换文档层（不动经文/注释） | `python kb\build\ingest_docs.py` 然后 `node scripts\build-docs.mjs` |
| 试跑前 3 篇 | `python kb\build\ingest_docs.py --limit 3`（产物写 `_work/docs.preview.*`） |
| 只统计不写盘 | `python kb\build\ingest_docs.py --dry-run` |
| 临时换源目录 | `--corpus-dir NAME=PATH`（可多次）或 `--egw-dir PATH` |
| 只重建某个语料 | `--corpora andrews`（注意：会覆盖 docs.jsonl，只保留该语料） |

## 校验

1. `kb\data\build_report.json` 的 `counts`：verses 31,102 / commentary 57,529 / docs 101 / doc_sections 1,983。
2. 库完整性：
   ```bat
   node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('D:/dsh-home/shengdao-kb/kb/data/corpus.sqlite',{readOnly:true});console.log(d.prepare('PRAGMA integrity_check').get());d.close()"
   ```
3. 工具侧：`kb_stats` 的 `dbPath` 应指向新库；`kb_search({q:"安息日"})` 返回 60 条（20 经 / 20 注 / 20 档）。

## 部署（本机）

- profile 配置 `D:\dsh-home\profiles\desktop\cordis.patch.yml` 里 `shengdao-kb` 的 `dbPath`
  指向 `corpus.sqlite`。
- `profiles\desktop\node_modules\dsh-plugin-shengdao-kb` 是指向
  `D:\dsh-home\plugins-local\dsh-plugin-shengdao-kb` 的 **junction**——只改一处，避免两份代码分叉。

## 踩过的坑

1. **WinError 32 / 文件占用**：DSH 还开着库时 `build_db.py` 删不掉 `corpus.sqlite`。先重启 DSH 或退出后再重建；
   `-wal` / `-shm` 残留也要一起删。
2. **改了代码但没生效**：确认改的是 `plugins-local` 这一份（曾经 `知识库` 里另有一份副本，改了没用）。
3. **别把 `*.bak-*`、`*.sqlite-wal`、`*.sqlite-shm` 提交进 git**（`.gitignore` 已排除）。
4. **文档层优先级**：`data/docs.sqlite` 存在时插件会 ATTACH 它，主库里同名的文档表被忽略；
   两边内容不一致以 `docs.sqlite` 为准。
5. **路径写死**：`_work/andrews_scrape/*.py` 里仍有绝对路径常量，搬动目录时要一起改。
