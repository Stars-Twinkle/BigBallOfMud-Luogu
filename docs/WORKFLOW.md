# 开发流程

## 0. 环境

只需要 Node.js ≥ 18，**没有任何 npm 依赖**（`tools/` 全是标准库）。

```bash
node --version    # 本机用的是 DSH 自带运行时
```

如果 `node` 不在 PATH，用绝对路径跑即可，脚本不依赖工作目录。

---

## 1. 为什么要拆包

交付件是**单文件**：803 KB 里 82.5% 是 5 个巨型字符串。直接在 `bigballofmud-luogu-switch.user.js`
里改样式，等于在 22 万字符的单行字符串里做手术 —— 编辑器会卡、diff 会变成"整行替换"、
review 无法进行。

拆包后是 12,892 行正常源码：

| 文件 | 行数 | 对应常量 |
|---|---|---|
| `src/css/main.css` | 5,157 | `CSS_MAIN` |
| `src/css/school.css` | 1,970 | `CSS_SCHOOL` |
| `src/player/player.html` | 184 | `PLAYER_HTML` |
| `src/player/player.css` | 1,146 | `PLAYER_CSS` |
| `src/player/player.js` | 4,435 | `PLAYER_JS` |
| `src/host.template.user.js` | 2,725 | 宿主代码（占位符已就位） |

**关键保证**：`src/` 能**逐字节**重建出当前交付件。这不是"尽量接近"，
而是 `npm run check` 每次都会断言的事实 —— 所以拆包本身没有引入任何改动。

---

## 2. 首次拆包（已完成，重跑幂等）

```bash
npm run unbundle        # 生成 src/，已存在的文件会跳过
npm run check           # 断言：src/ → 交付件，逐字节一致
npm test                # 全套体检 + 配色三态行为测试
```

想用交付件的当前内容覆盖本地 `src/`（丢弃自己的改动）时：

```bash
npm run unbundle:force
```

---

## 3. 日常改动

```bash
# 1) 改源码
#    - 样式：src/css/main.css（主站）/ src/css/school.css（网校）
#    - 宿主逻辑：src/host.template.user.js
#    - 播放器：src/player/player.{html,css,js}
#    注意：src/host.template.user.js 里 CSS_MAIN 等 5 个常量已变成 "@@BUNDLE:NAME@@" 占位符，
#          不要在那里写样式 —— 写进对应的 css / html / js 文件。

# 2) 生成产物（写到 dist/，不动交付件）
npm run build

# 3) 体检
npm run verify
```

`dist/bigballofmud-luogu-switch.user.js` 就是可以直接装进篡改猴的东西。

### 只改样式时的快捷循环

样式改动不需要重新理解宿主逻辑：

```bash
npm run build && npm run check
```

`check` 会告诉你 `src/` 与交付件是否已经不同 —— 不同是正常的（你刚改过），
它真正的作用是**验证打包没有引入意外字符**（转义、换行、BOM）。

---

## 4. 在浏览器里验证

三种方式，按"改动大小"选：

**A. 临时装一份（最常用）**

1. `npm run build`
2. 篡改猴 → 添加新脚本 → 全选删除 → 粘贴 `dist/bigballofmud-luogu-switch.user.js` → `Ctrl+S`
3. 刷新洛谷页面

> ⚠️ 交付件里带 `@updateURL` / `@downloadURL`。装 `dist/` 那份时，
> 篡改猴 24 小时内会去 GitHub Pages 拉线上版并**覆盖你的本地改动**。
> 调试期间把这两行注释掉，或者把 `@version` 改成一个很大的值。

**B. 直接装线上版对比**

用来判断"这个问题是我改坏的，还是本来就有"。

**C. 控制台诊断**

```js
__slDebug()
// → { mode, attr, isDark, switchDurationMs, fixedCount }

window.__bomPlayer.state()     // 播放器当前队列与进度
window.__bomPlayer.playById(id) // 直接载入某首歌（排查"某首播不了"）
window.__bomGM                 // 播放器拿到的 GM 能力桥
```

样式是否注入成功：F12 → 元素面板搜 `bigballofmud-luogu-selfstyle`，
主站那份 `<style>` 的内容长度约 22 万字符。

---

## 5. 发布

```bash
npm test                  # 必须全绿（红线项见下）
npm run build:inplace     # src/ → 交付件（覆盖仓库根那个文件）
npm run bump              # @version 序号 +1（会同时改模板，否则 check 会报不一致）
git commit -am "…" && git push
```

`@version` 是 `YYYYMMDD.NN`，篡改猴只比字符串大小 —— **每次发布必须让它变大**，
否则线上用户永远收不到更新。

日期锚点默认不动（沿用现状）；想重新锚定到今天：

```bash
npm run bump -- --date
```

### 红线（`verify` 会挡住的）

| 检查 | 为什么是红线 |
|---|---|
| `CSS_MAIN` / `CSS_SCHOOL` 里出现 `@-moz-document` | 那是 Stylus 语法，原生 `<style>` **整块忽略** —— 样式等于没注入 |
| 出现 `data-v-*` 哈希 | 洛谷每次构建都变，粘上去当次能用、下次就废 |
| 出现 `color: … !important` | 会把彩底标签的白字压黑（项目铁律，脚本注释里解释了原因） |
| `PLAYER_CSS` 动了 `--lg-*` | 会污染洛谷主题变量（播放器必须用 `--bpl-*`） |
| 两份令牌层**声明**不一致 | 主站与网校观感会分叉，且极难排查 |
| `src/` 与交付件不一致 | 说明改了源码没重新打包 |
| 语法检查失败 | `new Function(PLAYER_JS)` 会在运行时才炸，必须提前拦 |

---

## 6. 与原有 `evidence/` 流程的关系

交付件注释里写的原流程是：

```
evidence/播放器/player.html  --build_player_bundle.mjs-->  PLAYER_HTML/CSS/JS
             （样式源）      --build_userscript.mjs------>  CSS_MAIN / CSS_SCHOOL
                                                            ↓
                                              bigballofmud-luogu-switch.user.js
```

那套脚本**不在仓库里**（见 [FINDINGS.md](./FINDINGS.md) 第 2 条）。本仓库现在的等价流程是：

```
src/player/player.html  ─┐
src/player/player.css   ─┼─ bundle.mjs ─→ dist/ ──(build:inplace)──→ 交付件
src/css/*.css           ─┤
src/host.template.user.js┘
```

能力上等价，差别只有两点：

1. 原流程是"从 evidence 生成"，现在是"从 src/ 生成" —— 都需要有人手工维护源文件，
   区别是后者**已经在仓库里**，外部贡献者能直接改；
2. 校验脚本是重建的，不是原来那套。原来的断言（"两份令牌层逐字一致"、
   "样式 270 项全绿"）在注释里被提到过，但具体清单没有随仓库发布，
   所以 `tools/verify.mjs` 是按 README 与源码注释里**写下来的**约束重建的，
   不代表覆盖了原脚本的全部断言。

---

## 7. 排查手册

**`npm run check` 报第一处差异**

说明 `src/` 与交付件不同。两种可能：你改过源码没重新打包（正常），
或者打包链路有 bug（不正常）。看它打印的"第 N 行附近偏移"，
如果差异出现在某个 `@@BUNDLE:…@@` 占位符处，说明模板里的占位符被破坏了。

**`npm run unbundle` 报"无法无损还原"**

说明某个字符串字面量里出现了 `JSON.stringify` 不会产生的转义形式
（例如手写的 `\'`、`\xNN`、`\u{…}`）。这时不能拆包 —— 拆了之后合不回去。
先手工把那处转义改成标准形式。

**改完样式没生效**

1. 确认跑过 `npm run build`（改 `src/` 不会自动同步到交付件）
2. 确认篡改猴里装的是新版本（`@version` 有没有变大）
3. F12 看 `<style id="bigballofmud-luogu-selfstyle">` 的内容长度变没变
4. 洛谷是 SPA，硬刷新用 `Ctrl+F5`

**改完播放器没生效**

播放器靠 `new Function(PLAYER_JS)` 执行，语法错误**不会**在加载时报，
而是在挂载时静默失败。所以每次改完先跑 `npm run verify`（它会 `node --check`）。

**发布后不确定用户能不能更新**

```bash
npm run check:update                     # 线上版本 vs 交付件 → 应输出「已是最新」
npm run check:update -- --as 20261027.149   # 假装旧版 → 应输出「有新版本」
```

它会按脚本自己的规则逐个试 `UPDATE_URLS`（第一个是 GitHub Pages，也就是 `@updateURL`），
用**从模板里抽出来的** `cmpVersion` 比对，并顺带检查 `@updateURL` / `@downloadURL` /
`@connect` 有没有和这个通道对上。要联网，所以不在 `npm test` 里。

> Pages 的部署有几秒到一分钟的延迟：刚 push 完立刻查，可能还拿到上一版。

---

## 8. 史料区与「改样式前的 12 条」

history/ 里放着早期的样式源 igballofmud-luogu.user.css（7,091 行 Stylus UserStyle，
末版在提交  1baa32，2026-10-26 单文件化时被删）。它**不参与构建**，只用于查"某个效果当初怎么写的"，
以及保留两份现在别处已经没有的东西：

- **段落目录**（76 段，并解释"段落顺序 = 层叠顺序，不许重排"）
- **编者须知 12 条**（每条都是踩过的坑）

12 条已整理成 [RULES.md](./RULES.md)，其中能机械判定的 5 条接进了 `tools/verify.mjs`：

| 规则 | 检查项 |
|---|---|
| 1 禁止 `color: … !important` | `verify` |
| 2 禁止 `transform`（位移用 `translate` / `scale`） | `verify`（区分真位移与合成层提示） |
| 7 禁止 `data-v-*` | `verify` |
| 8 圆括号平衡 / 列表不以逗号结尾 | `verify` |
| 9 `:has()` 不与普通选择器混写 | `verify` |

其余（一处玻璃一个承载体、层叠上下文禁区、背景图只挂 `html`、类名必须实证）靠 review ——
机器判不了取向。改样式前建议先扫一眼 [RULES.md](./RULES.md)。