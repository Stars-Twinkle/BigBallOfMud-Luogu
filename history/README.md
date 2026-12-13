# history/ —— 史料区，不参与构建

这个目录里的东西**不是**构建输入，`tools/` 也不读它。放这里只为两件事：
查"某个效果当初怎么写的"，以及别让规则只活在某次提交的注释里。

## bigballofmud-luogu.user.css

- **是什么**：项目的原始样式源，一份独立的 Stylus UserStyle（`==UserStyle==` 头 + `@var select colorMode`）。
  7,091 行 / 381.6 KB，四个 `@-moz-document` 域块（主站三块 + 网校一块）。
- **从哪来**：`git cat-file -p 01baa32:bigballofmud-luogu.user.css`。
  blob `21d935963effe0211bb3b9fe47853c8235ffd004`，归档时已逐字节校验。
- **为什么在这里**：`99112b3`（2026-10-26，"同步远端 main 到 2ca2c34（单文件交付 + 音乐播放器 + 边缘折射）"）
  把它从工作树删了 —— 项目从此改成"样式打包进油猴脚本、只交付一个 `.user.js`"。
  文件本身仍留在 git 历史里（189 个提交动过它），但 README 写"仓库里没有单独的 `.user.css` 源文件"，
  后来的人就以为它彻底没了。
- **为什么不能直接当构建源**：它停在 **2026-10-26**，之后一个月（`main` 一直改到 12-01）的所有
  样式改动都只存在于交付件里。现在的构建源是 `src/css/main.css` + `src/css/school.css`
  （从交付件拆出来的、更新的版本，且 `tools/bundle.mjs --check` 能逐字节还原）。
- **它比现在多什么**：
  1. 开头的「**段落目录**」—— 76 段的顺序索引，并解释了"段落顺序 = 层叠顺序，不许重排"；
  2. 开头的「**编者须知 12 条**」—— 每条都是踩过的坑，原文见 [../docs/RULES.md](../docs/RULES.md)；
  3. 域块划分与 Stylus 变量（现在是脚本注入 `<style>`，没有这些）。

> 想拿它跟现在的样式对照：
> `git diff 01baa32:bigballofmud-luogu.user.css src/css/main.css`
> 注意两者**分层不同**（它是 Stylus 域块，现在是合并后的两段），diff 会很吵，只适合查具体段落。

## 与另外两份历史材料的关系

- `BigBallOfMud-Luogu.bundle`（仓库外，`F:\Computer_20261213\…`）：55 个 `sync:` 提交，
  覆盖 2026-10-25 → 11-08，全部指向 GitHub 上的真实 sha 且**树逐字节一致**（纯镜像，无额外工作）。
- 提交信息里的 `evidence/脚本与语料/*.mjs`（`check_purecss.mjs` 等四个校验脚本）：
  **从未进入过任何 git 历史**，这里没有、bundle 里也没有。能抢救的只有它们被引用时写下的规则，
  已整理进 [../docs/RULES.md](../docs/RULES.md)。
