# 审计发现

审计日期：2026-12-05　对象：`main` @ `3e76321`（443 个提交，3 个标签段落在 3.1.0）

按「会不会咬到下一个开发者」排序，不是按改动量排序。
每条都给了可复现的取证方式。

---

## 1. 边缘折射：实现被整段删除，README 仍在宣传　`P0`

**现象**：README 把「真实的边缘折射（SDF 位移图 + `feDisplacementMap`）」列为交付件的第 ④ 项卖点，
并在自定义机制、常见问题、兼容性三处继续描述它 —— 但代码里已经一行都不剩。

**取证**：

```bash
# 代码侧：全部 0 命中
git show HEAD:bigballofmud-luogu-switch.user.js | grep -c -E 'isChromium|ensureRefractFilter|sdfRoundRect|buildDisplacementMap|__slRefractWhy|data-sl-refract'
# → 0

# 只剩两处痕迹：一段注释（host 模板 1578–1590）和一个空 try（2604–2609）
```

- 删除发生在 **`ff6dd69`（2026-11-29）**：`-430 行`，只改了交付件。
- 该提交的信息是「AI 回复的徽标换成图床直链（洛谷只认 http(s) 图片）」—— 与内容完全无关。

**README 里仍在宣传的位置**：第 34 行（④ 卖点）、第 213 行（`var REFRACT_*`）、
第 401 / 408 / 410 行（`REFRACT_BUDGET`、`data-sl-refract`）、第 431 行（Chromium 专有）。

**残留物**：

```js
// src/host.template.user.js:2604–2609
if (isMain) {
    setTimeout(function () {
        try {
        } catch (e) { /* 忽略 */ }
    }, 600);
}
```

这是原折射挂载点，函数体被清空后空壳留下了。

**处置建议**（二选一，别停在中间态）：

- **补回**：历史实现在 `bff205a`（2026-10-28，按 WebLiquidGlass 重写的那版），
  `git show bff205a:bigballofmud-luogu-switch.user.js` 可取回，再按当前结构重接；
- **移除宣传**：删 README 那 5 处、删空 `try`、删那段已无实现的注释，
  并把 `tools/verify.mjs` 的文档漂移检查保留（它现在会一直提醒这件事）。

> 现在的 `npm run verify` 会稳定报这一条，直到两者对齐。

---

## 2. 源码树不在仓库里　`P0`

**现象**：仓库只有 3 个文件：

```
bigballofmud-luogu-switch.user.js
README.md
LICENSE
```

但交付件里的注释反复指向一套外部构建物：

| 注释里点名的路径 | 现状 |
|---|---|
| `evidence/脚本与语料/build_userscript.mjs` | 不在仓库 |
| `evidence/脚本与语料/build_player_bundle.mjs` | 不在仓库 |
| `evidence/播放器/player.html` | 不在仓库（播放器的真正源文件） |
| `publish.ps1`（版本号 +0.01） | 不在仓库 |

README 第 452 行也自陈「项目内部保留了一整套校验脚本与证据记录」—— 内部，不外发。

**影响**：

1. 播放器（4,435 行 JS + 1,146 行 CSS + 184 行 HTML）**没有可编辑的源文件**，
   想改一个按钮就得在 18 万字符的单行字符串里做手术；
2. 样式同理（`CSS_MAIN` 22 万字符压在一行里），任何 diff review 都会失效；
3. 注释里说"改完重跑脚本即可"的流程，对外部贡献者不可用。

**本次处置**：已在 `tools/` 下重建了等价能力（详见 [WORKFLOW.md](./WORKFLOW.md)）：
拆包后是 12,892 行可读源码，且**能逐字节还原**回交付件，
所以从现在起改样式/播放器不必再碰那个巨型字符串。

---

## 3. 提交信息坍缩成一句　`P1`

**现象**：最近 **72 个提交**共用同一条信息
「AI 回复的徽标换成图床直链（洛谷只认 http(s) 图片）」，横跨 2026-11-15 → 12-01。

```bash
git log --pretty=format:'%s' | sort | uniq -c | sort -rn | head -3
#   72 AI 回复的徽标换成图床直链（洛谷只认 http(s) 图片）
#    ...
```

**而且这些提交里有重活**（同一句信息下藏着的大改动）：

| 提交 | 改动 | 实际内容 |
|---|---|---|
| `ff6dd69` | −430 行 | 删除整套边缘折射（见第 1 条） |
| `9ebe81c` | +635 / −396 | 1031 行重写 |
| `11ace6e` | +398 / −637 | 1035 行重写 |

**影响**：`git log` / `git blame` 对最近三周完全失去考古价值。
第 1 条那种误删，正是这样藏起来的 —— 只有 `git log -S` 这种逐字搜索才捞得出来。

**处置建议**：发布脚本生成信息时至少带上「改了什么文件 + 一行摘要」；
如果生成器有 bug，先修生成器，再谈发布。

---

## 4. README 有一处体积数字明显过时　`P2`

| 位置 | 说法 | 实际（UTF-8 字节） | 偏差 |
|---|---|---|---|
| 第 34 行 | 约 835 KB | 803 KB | +4%，可接受 |
| 第 56 行 | 文件约 675 KB | 803 KB | −16%，已过时 |

> 这里踩过一次坑值得记下来：第一次核对时用 `string.length`（UTF-16 码元数）当体积，
> 得到 650 KB，于是误判"835 KB 严重偏大"。交付件里有大量中文注释，
> **字符数比字节数小 23%**。核对体积一律用 `Buffer.byteLength(s, 'utf8')`。

`npm run verify` 现在会自动比对 README 里所有 `NNN KB` 的说法（按字节），偏差 >10% 才报警，
所以它只会盯第 56 行那一条。

---

## 5. 死代码与过期注释　`P2`

| 位置 | 内容 |
|---|---|
| host 2604–2609 | 空 `try { } catch` —— 折射挂载点残留 |
| host 1578–1590 | 整段注释详细描述已不存在的折射链路（SDF → 位移图 → `feDisplacementMap`） |
| `src/player/player.js:1–13` | 注释说「设计成 `createPlayer()` 是纯 DOM + 闭包」，实际对外接口是 `window.__bomPlayer`，没有 `createPlayer` |

这类注释比没有注释更贵：下一个人会照着它去找函数。

---

## 6. 两份令牌层的注释漂移　`P3`

`CSS_MAIN` 与 `CSS_SCHOOL` 各有一份 `:root` 令牌层。README 说两份**逐字相同**，
实际是：**51 条声明逐条相同，注释差 17 行**（主站那份多了两段"为什么这么调"的解释）。

不影响渲染，但「逐字相同」的措辞会让校验脚本要么误报、要么被写成 `includes()` 放过。
本次校验器改成**比较声明集合**，并把注释差异降级为提示。

---

## 7. 版本号日期锚点不前进　`P3`

`@version` 是 `20261027.149`：序号一路 `.001 → .149` 单调递增，
但日期段从 10-27 起就没再动过，而提交一直做到 12-01。

Tampermonkey 的更新检查只比字符串大小，**所以更新是正常工作的**，
但人读版本号会以为这是 10 月 27 日的发布。`tools/bump-version.mjs --date` 可以重新锚定。

---

## 8. 许可署名与仓库主体不一致　`P3`

`LICENSE` 第 2 行是 `Copyright (c) 2026 acerkaio`，而仓库属主是 `Stars-Twinkle`。
可能是同一人的两个 ID，但对外授权文件里出现第三个名字，建议确认后统一。

---

## 9. 换行符会静默破坏「可重建」这件事　`P2`（已在本次修复）

这是**任何人 clone 下来做开发都会踩**的坑，所以单列一条。

**现象**：MinGit 的系统配置里 `core.autocrlf = true`，于是 clone 时把所有文本文件
从 LF 改写成 CRLF 存到工作区。交付件的**索引内容（blob）其实是 LF**，
但你在磁盘上拿到的是 CRLF。

对交付件本身无害（浏览器不在乎）。致命的是它会让"源码 → 交付件"这条路走不通：

1. `src/player/player.js` 检出成 CRLF；
2. `bundle.mjs` 用 `JSON.stringify` 把它编码进 `PLAYER_JS` → 字符串里出现 `\r\n` 转义；
3. 而交付件里那份 `PLAYER_JS` 的换行是 `\n`（解码后可验证）；
4. 于是 `npm run check` 永远对不上，而且报的差异在**一行 18 万字符的字符串**里，
   几乎不可能看出是换行问题。

**修复**：加了 `.gitattributes`，把 `* text=auto eol=lf` 以及各类源码后缀显式锁成 LF。
这样无论谁 clone、无论本机 `core.autocrlf` 是什么，工作区拿到的都是 LF，
`check` 才有意义。

> 顺带一条：交付件在磁盘上的字节数不变（换行从 CRLF 变 LF 会少 2,725 字节，
> 但 blob 一直是 LF，所以"规范形态"的 822,077 字节才是准的）。报体积用 803 KB。

---

## 附：确认没问题的部分

审计里也顺手验证了一批"看起来会坏、其实没坏"的点，记在这里免得后人重复怀疑：

- **样式铁律守得住**：交付件里 `color: … !important` 0 处、`data-v-*` 哈希 0 处、
  `@-moz-document` 0 处（Stylus 语法已剥干净，否则原生 `<style>` 会整块忽略）。
  注释里大量出现这些字样，但都是"为什么不用"的说明 —— 校验器必须先剥注释再判断，
  否则会得到 5 处假阳性。
- **播放器样式没有污染主题变量**：`PLAYER_CSS` 里 `--lg-*` 0 处，全部走 `--bpl-*`。
- **`@grant` 与 `GM_*` 调用一致**：脚本用到的 `GM_getValue` / `GM_setValue` /
  `GM_xmlhttpRequest` / `GM_setClipboard` / `GM_cookie` / `unsafeWindow` 全部有声明。
- **`@connect` 里 `music.126.net` 的正确性**：`outer/url` 会 302 到 `m801/m704.music.126.net`，
  缺这条时下载永远是空 —— 这行是有意加的，别当冗余删掉。
- **语法层面**：交付件整体、`PLAYER_JS`、宿主模板都能过 `node --check`。
