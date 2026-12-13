# 架构说明

> 这份文档描述的是**交付件当前实际实现**，不是 README 的宣传口径。
> 两者不一致的地方单列在 [FINDINGS.md](./FINDINGS.md)。

## 1. 交付件形态

仓库里只有一个交付件：`bigballofmud-luogu-switch.user.js`，约 801 KB（820,708 字节）/ 2,703 行。

它的体积几乎全部来自 5 个巨型字符串常量，也就是"把源码打包进脚本"：

| 常量 | 内容 | 行数 | 字符数 |
|---|---|---|---|
| `CSS_MAIN` | 主站样式（`www.luogu.com.cn`） | 5,157 | 223,529 |
| `CSS_SCHOOL` | 网校样式（`class.luogu.com.cn`） | 1,970 | 77,577 |
| `PLAYER_HTML` | 播放器 DOM | 184 | 8,400 |
| `PLAYER_CSS` | 播放器样式 | 1,146 | 32,476 |
| `PLAYER_JS` | 播放器逻辑 | 4,435 | 187,393 |

**5 个字符串占交付件的 82.7%**（662.4 KB / 801 KB），真正的宿主代码只有约 139 KB / 2,703 行。

这些常量都是标准 JS 双引号字面量，且能被 `JSON.stringify` **逐字节还原**。这是
`tools/unbundle.mjs` + `tools/bundle.mjs` 能做到往返一致的前提（`npm run check` 会断言）。

源码里还留着两组构建标记，说明它们原本由外部脚本注入：

```
/* ==SELF-CONTAINED-STYLE-BEGIN== */   … CSS_MAIN / CSS_SCHOOL …
/* ==SELF-CONTAINED-STYLE-END== */

/* ==PLAYER-BUNDLE-BEGIN== */         … PLAYER_HTML / PLAYER_CSS / PLAYER_JS …
/* ==PLAYER-BUNDLE-END== */
```

注释里点名的生成器是 `evidence/脚本与语料/build_userscript.mjs` 与
`evidence/脚本与语料/build_player_bundle.mjs`、`evidence/播放器/player.html`。
**`evidence/` 整个目录不在仓库里**（见 FINDINGS 第 2 条）。

> 但**样式**的原始来源没丢：项目早期的 `bigballofmud-luogu.user.css`（7,091 行 Stylus 源，
> 带「段落目录」与「编者须知 12 条」）一直躺在 git 历史里，已归档到 [../history/](../history/)。
> 它停在 2026-10-26，内容比现在旧，**不能当构建源**，只用于查历史写法；
> 构建源仍是 `src/`。

## 2. 宿主代码分区

`src/host.template.user.js` 按功能分段，段落标题都是中文长注释，行号对应拆包后的文件：

| 行 | 段 | 职责 |
|---|---|---|
| 1–74 | 元数据与总说明 | `==UserScript==` 头、`@grant` / `@connect`、设计取舍 |
| 75–142 | GM 能力桥接 | 把 `GM_xmlhttpRequest` 等挂到 `unsafeWindow.__bomGM`，供 `new Function` 执行的播放器使用 |
| 143–168 | `CONFIG` | 行为开关：配色按钮、守卫、防抖、调试 |
| 169–207 | 基础件 | `MODE_KEY`、`lsGet` / `lsSet`、三态 `MODES`、`isMain` / `isSchool` |
| 209–306 | 一、配色模式 | `getMode` / `applyMode` / `isDarkNow` / `switchDurationMs` |
| 307–460 | 二、顶栏切换按钮 | 主站挂"私信/通知"右侧，网校挂侧栏"学习"下方 |
| 461–1005 | 二·六、插件设置面板 | 液态上下文菜单：配色、自动续播、AI Key/模型、网易云、检查更新、曲库、关于 |
| 1006–1046 | 二·五、网校剥内联主题色 | 删掉网校写死在内联 `style` 上的 `background-color` / `color` |
| 1048–1072 | 三、切换过渡 | 切换瞬间给 `<html>` 加 `.sl-theme-switching`，把全站过渡压成 `--sl-switch-duration` |
| 1074–1251 | 四、对比度守卫 | 深色下量"最终计算色"，只修读不清的前景色 |
| 1252–1255 | 五、启动 | 只剩段标题；真正的启动流程在文件末尾的 `whenRoot` |
| 1256–1299 | 六·二、个人主页图表浮窗 | 改用指针驱动定位 |
| 1300–1414 | 背景图同步 | 从 `.theme-page` 读 `--theme-body-image`，搬到 `<html>` 的 `--sl-bg-active` |
| 1415–1510 | 主题编辑器微调 | 隐藏与美化冲突的设置项，两项前置动作（毛玻璃→标准、文字色→白） |
| 1511–1541 | 文章标题内联黑字 | 深色下改 `style.color`，浅色写回原值（幂等） |
| 1542–1576 | 样式注入 | 挑 `CSS_MAIN` / `CSS_SCHOOL` 塞进 `<style id="bigballofmud-luogu-selfstyle">` |
| 1578–1618 | AI / 网易云常量 | `AI_KEY_STORE` / `AI_ENDPOINT` / 图床徽标 / `NCM_COOKIE_STORE` / `slLog` |
| 1629–1907 | 网易云扫码登录 | 扫码、`GM_cookie` 取 `MUSIC_U`、账号卡片与歌单列表 |
| 1908–2397 | AI 回复生成 | 读讨论上下文、调 DeepSeek、拼洛谷 Markdown、写剪贴板、验证码识别 |
| 2399–2416 | 播放器捆绑 | 注释 + `PLAYER-BUNDLE` 标记区，三个 `PLAYER_*` 常量 |
| 2518–2550 | `mountPlayer()` | 只在主站、≥900px 时用 `new Function(PLAYER_JS)` 执行 |
| 2551–2691 | `whenRoot()` 主流程 | 所有子系统的挂载顺序与轮询节流 |
| 2693–2703 | `__slDebug()` | 控制台诊断入口 |

## 3. 运行时序

```
document-start（早于 Stylus，所以首屏不闪）
        │
        ├─ GM 能力桥接 → unsafeWindow.__bomGM
        ├─ injectStyle()            ← 立刻塞 <style>；head 未就绪则挂到 <html>
        ├─ applyMode(getMode())     ← 写 <html data-sl-theme> + 内联 color-scheme
        │
        └─ whenRoot(...)            ← <html> 可用之后
               ├─ applyMode 再落一次（幂等，防 SPA 重建属性）
               ├─ tweakThemeEditor()   /theme/ 路径，500ms 轮询
               ├─ fixDarkArticleText() 800ms 轮询
               ├─ syncThemeBackground() + watchThemePage() + 1000ms 轮询
               ├─ 路由钩子：popstate + 包装 history.pushState/replaceState
               ├─ mountPlayer()       DOMContentLoaded + 300ms
               ├─ fixEloTooltip()     主站
               ├─ stripInlineTheme()  网校，1000ms 轮询
               ├─ 切换按钮 / 设置按钮 / AI 按钮：1000ms 轮询纠偏
               └─ 对比度守卫：resetGuardMarks → scheduleGuard(120)
                               + MutationObserver(childList) + 媒体查询变化
```

轮询是这个项目的常态（宿主 9 个 `setInterval`），因为洛谷是 SPA，节点会被反复重建。
注释里多次解释了**为什么不再加全站 MutationObserver**：那会让每个元素的样式变化都触发
`getComputedStyle`，在 SPA 上几乎每帧一次，实测"延迟巨大"。

## 4. 样式体系

三层结构，都在 `src/css/main.css` 里：

1. **令牌层**（第一段 `:root{…}`，51 条声明）
   所有可调参数的唯一来源。`CSS_MAIN` 与 `CSS_SCHOOL` 各持一份副本
   （`@-moz-document` 按域生效，变量不跨域继承），两份**声明逐条一致**，
   只有注释不同 —— `npm run verify` 会断言这一点。
2. **明暗两套**
   全靠原生 `light-dark()` + `color-scheme` 驱动，不用类名切换。
   浅色分支"就地消费"洛谷主题变量（`--theme-card-background` 等），
   深色分支用自带的一组 `--lg-*-dark`。

   > **配色只有一个来源：插件自己的三态（auto / dark / light）。**
   > 洛谷那边不管当前是浅色、还是开着深色测试版，都**不再参与决定**：
   > `applyMode()` 把 `color-scheme` 写进 `<html>` 的内联样式
   > （auto 时写 `light dark`，交给 `@media (prefers-color-scheme)` 去选），
   > 内联优先级高于洛谷自己的样式表，它写什么都盖不掉。
   > 说人话就是：先把页面钉成一个确定的底子，再把玻璃叠上去。
   > 以前还有第四态 `native`「跟随洛谷」，反过来把决定权交给洛谷 —— 已移除
   > （旧的 `sl-theme-mode=native` 会回落成 `auto`）。
3. **玻璃配方**
   亮描边（`--lg-border`）+ 镜面光斑（`--lg-spec`）+ 上缘高光（`--lg-rim`）+
   背光暗缘（`--lg-shade`）+ 小半径模糊（2–6px）+ 低饱和（`--lg-sat: 105%`）。

变量全部 `--lg-*`（玻璃）/ `--sl-*`（脚本契约）前缀。播放器另用 `--bpl-*`，
避免与洛谷主题那一套 `--lg-*` 互相覆盖。

**脚本与样式的契约**只有几个点，改任何一边都要顾到另一边：

| 契约 | 样式侧 | 脚本侧 |
|---|---|---|
| 明暗模式 | `:root[data-sl-theme]` + `light-dark()` | `applyMode()` 写属性 + 内联 `color-scheme` |
| 切换过渡 | `--sl-switch-duration` | `switchDurationMs()` 读它对齐时序 |
| 背景图 | `--sl-bg-image`（留空则脚本接管） | `syncThemeBackground()` 写 `--sl-bg-active` |
| 守卫标记 | 无（运行时内联色） | `data-sl-fixed` / `data-sl-prop` |

## 5. 状态与存储

| 键 | 位置 | 内容 |
|---|---|---|
| `sl-theme-mode` | localStorage | `auto` / `dark` / `light`（旧值 `native` 会被当成 `auto`） |
| `sl-autoresume` | localStorage | 播放器跨页续播开关 |
| `sl-theme-bg-image` | **GM 存储**（`GM_getValue`/`GM_setValue`） | 主题背景图缓存，跨域共享 |
| `sl-ai-key` / `sl-ai-model` | localStorage | DeepSeek Key 与模型（Key 不进脚本） |
| `sl-ncm-cookie` / `sl-ncm-account` | localStorage | 网易云 `MUSIC_U` 与账号信息 |
| `bomPlayer.lib.v2` | localStorage | 歌单结构、歌名、封面、字幕 |
| `bomPlayer.resume.v1` | localStorage | 续播状态 |
| 音频 Blob | **IndexedDB** | 以歌曲 id 为 key；按来源隔离，主站与网校不共享 |

背景图为什么走 GM 存储：`localStorage` 按域名隔离，网校读不到主站存的那份。

## 6. 网络与权限

`@connect` 覆盖：`music.163.com`、`music.126.net`（CDN 302 之后的真实域名，缺它下载永远是空）、
`y.qq.com`、`api.bilibili.com`、`api.deepseek.com`、更新检查的几个镜像。

**为什么要 `GM_xmlhttpRequest` 而不是 `fetch`**：这些接口返回 200 但不发
`Access-Control-Allow-Origin`，浏览器 `fetch` 必被拦。

**为什么网易云的歌必须先下载**：洛谷在页面 HTML 里用 `<meta http-equiv="Content-Security-Policy">`
写死了 `default-src`，白名单里没有媒体域，而 `media-src` 缺失会回退到 `default-src`。
把外链直接给 `<audio>` 会在请求发出前就被拦（`error 4` / `MEDIA_ELEMENT_ERROR: Media load rejected by URL safety check`）。
解法：`GM_xmlhttpRequest` 预取成 Blob 存 IndexedDB，因为 `blob:` 在白名单里。

## 7. 播放器子系统

特殊的运行环境：`mountPlayer()` 用 `new Function(PLAYER_JS)` 执行，
**脱离篡改猴沙箱**（`new Function` 的作用域是全局，不是外层闭包），所以：

- 拿不到闭包里的变量，必须靠 `unsafeWindow.__bomGM` 桥（脚本开头就挂好）；
- 要往页面派发事件必须用 `unsafeWindow.dispatchEvent`（沙箱里的 `window` 是副本）；
- 对外暴露 `window.__bomPlayer`，含 `playById` / `pause` / `state` 三个排查入口。

挂载门禁：只在主站、视口 ≥ 900px、`DOMContentLoaded + 300ms`。
播放器自己只有一层玻璃，内部小元件一律不加 `backdrop-filter`。

## 8. 开发闭环

```bash
npm run unbundle      # 交付件 → src/（幂等，已存在则跳过）
npm run build         # src/ → dist/（不碰交付件）
npm run check         # 断言 src/ 能逐字节重建出交付件
npm run verify        # 全套体检：元数据 / 样式铁律 / 令牌层 / 播放器 / 语法 / 文档漂移
npm run test:modes    # 配色三态的行为测试（最小 DOM 桩，从模板里抽真代码跑）
npm test              # = verify + test:modes
npm run bump          # @version 序号 +1
npm run build:inplace # 交付件 ← src/（发布前）
```

细节见 [WORKFLOW.md](./WORKFLOW.md)。
