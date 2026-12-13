# 编者须知（12 条硬规则）

这 12 条来自项目早期的样式源 `bigballofmud-luogu.user.css`（见
[../history/](../history/)），原文是文件开头的一段注释，并写明「校验脚本会强制其中大半」。
那套校验脚本（`evidence/脚本与语料/check_purecss.mjs`，240+ 条断言）从未进入 git，
规则本身也随着文件被删而只在历史里躺着 —— 所以在这里落一份。

**每条后面标了当前由谁保证**：`verify` 表示已接进 `tools/verify.mjs`（`npm test` 会跑），
`人工` 表示机器判不了、只能靠 review。

---

## 1. 禁止 `color: … !important`

要改文字色，用**更高特异性 + 不加 `!important`**，否则洛谷的语义色（`.lcolor-*`）会被一起刷掉。

- 由谁保证：`verify` —— 在剥掉注释后的样式上断言，0 处。
- 注意：`background-color` / `border-color` 的 `!important` 是允许的（大量用于压内联底色）。

## 2. 禁止 `transform`，位移一律用 `translate` / `scale` **属性**

洛谷用 `transform` 做弹窗居中，覆盖它会让弹窗"往右下跑再被弹回"。

- 由谁保证：`verify` —— 出现 `transform:` 就报警，并区分"带位移语义"（真违规）与"纯合成层提示"（需人工确认）。
- 现状：`src/css/main.css` 里 `.page-bar button` 还有一条 `transform: translateZ(0); will-change: transform;`，属于后者，**待人工确认是否保留**。

## 3. 一个区域只留一个玻璃承载体

父与子都铺玻璃 = "多层玻璃"（用户反馈过 6 次）。该留外层还是内层，**先问清取向**：
比赛列表留每项，通知中心留外层大卡。

- 由谁保证：**人工**。机器只能查"某条规则是否同时给父子铺了玻璃"，判不准取向。

## 4. `backdrop-filter` / `filter` / `isolation` 会创建层叠上下文

绝不要给"承载浮层的容器"加它们；也不要给内容层加 `z-index`
（会让浮层被困、遮罩盖住弹窗 → 表现是"弹窗点任何地方都收回"）。

- 由谁保证：**人工** + 历史教训。相关注释见 `main.css` 的 ④-b 段与 `.l-card:has(canvas)` 一节。

## 5. 背景图只由 `html` 承担

内容层一律不画整屏壁纸（否则盖住签名水印，也会让新旧前端亮度不一致）。

- 由谁保证：**人工**。脚本侧由 `syncThemeBackground()` 写 `<html>` 的 `--sl-bg-active`，
  样式侧 `.theme-page::before` 已被清空背景（改动时别加回去）。

## 6. 类名不许猜

只用 `evidence/` 语料或用户 DevTools 实证过的类名，并登记进 `evidence/第三方类名.json`
（校验会报"无法解释的类名"）。

- 由谁保证：**人工** —— `evidence/` 从未入库，这份登记表已不存在。
  替代做法：改动涉及新类名时，把 DevTools 片段或抓取到的产物 URL 写进提交信息。

## 7. 禁止 `data-v-*` 哈希类名

每次构建都会变。

- 由谁保证：`verify` —— 断言 0 处。

## 8. 选择器列表不许以逗号结尾；圆括号、花括号都要平衡

`, )` 会让整条 `:is()` 被浏览器直接丢弃。另外注释里不许再出现"斜杠加星号"那两个字符的组合（会导致注释提前结束）。

- 由谁保证：`verify` —— 圆括号配对 + `,\s*)` 检测。
  （"注释里出现 `/*`"这一条没做：剥注释时无法与真正的嵌套区分，误报率高。）

## 9. `:has()` 必须单独成条

不要与普通选择器混写在同一个选择器列表里 —— 不支持 `:has()` 的解析器会把整条列表判为无效，
连普通成员一起丢掉。

- 由谁保证：`verify` —— 按括号外的逗号切分列表项，只报警"`has` 成员与非 `has` 成员混排"。
  全部成员都带 `:has()` 的列表是合规的（例如 `.a:has(x), .b:has(x)`），不算违规。

## 10. 段落顺序就是层叠顺序

不要为了"好看"重排（例如 ⑲ 必须放在最后、⑥-f 必须在卡片段之后、⑦-a/⑦-b 必须晚于 ⑦）。

- 由谁保证：**人工**。历史源文件里那份 76 段「段落目录」解释过原因，见 `history/`。

## 11. 一处玻璃五件套

镜面光斑 + 斜向缎面 + 亮上缘/暗下缘/内发光 + 描边 + 模糊。只染一层 `background-color`
会看起来"平的"，没有玻璃感。

- 由谁保证：**人工**。变量都在令牌层（`--lg-spec` / `--lg-sheen` / `--lg-rim` /
  `--lg-shade` / `--lg-glow` / `--lg-border` / `--lg-blur*`），有现成配方可抄。

## 12. 改完必须跑四处校验

原文点名的是四个脚本（**均已不存在**）：

```
node evidence/脚本与语料/check_purecss.mjs        （样式，240+ 条断言）
node evidence/脚本与语料/test_switch_script.mjs   （油猴脚本）
node evidence/脚本与语料/test_single_file.mjs     （交付件完整性）
node evidence/脚本与语料/verify_before_after.mjs  （层叠对照）
```

现在的替代：

| 原来的脚本 | 现在 |
|---|---|
| `check_purecss.mjs` | `node tools/verify.mjs`（规则 1/2/7/8/9 + 花括号 / 令牌层一致性 / 播放器捆绑） |
| `test_switch_script.mjs` | `node tools/test-modes.mjs`（配色三态行为，8 个场景） |
| `test_single_file.mjs` | `node tools/bundle.mjs --check`（`src/` 能否逐字节重建交付件） |
| `verify_before_after.mjs` | **没有替代** —— 层叠对照需要真实页面，目前只能人工看 |

一条命令跑前三个：`npm test`。

---

## 附：这些规则为什么值得单独留一份

`history/bigballofmud-luogu.user.css` 被删掉之后，上面这些结论只剩两种存在形式：
分散在 189 条提交信息里，或者什么都不剩。第 3、4、5、6 条尤其典型 —— 它们都是
**同一个 bug 反复出现 3~6 次**才总结出来的，而对应的校验脚本从来没进过仓库。

下次有人想"顺手加个 `transform` 做动画"，希望他能先看到第 2 条和当年的用户反馈。
