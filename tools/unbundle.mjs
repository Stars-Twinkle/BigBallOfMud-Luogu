#!/usr/bin/env node
/**
 * 拆包：bigballofmud-luogu-switch.user.js → src/
 *
 * 结果：
 *   src/host.template.user.js   宿主代码（5 个巨型字面量换成 "@@BUNDLE:NAME@@" 占位符）
 *   src/css/main.css            主站样式       (原 CSS_MAIN)
 *   src/css/school.css          网校样式       (原 CSS_SCHOOL)
 *   src/player/player.html      播放器 DOM     (原 PLAYER_HTML)
 *   src/player/player.css       播放器样式     (原 PLAYER_CSS)
 *   src/player/player.js        播放器逻辑     (原 PLAYER_JS)
 *
 * 用法：node tools/unbundle.mjs [--force]
 *      默认不覆盖已存在的 src/ 文件（避免把本地改动冲掉）。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT, SHIPPED, TEMPLATE, BUNDLES, placeholder,
  endOfStringLiteral, readUtf8, writeUtf8, fail, ok, info,
} from './bundle-lib.mjs';

const force = process.argv.includes('--force');
const shipped = readUtf8(SHIPPED);

let template = shipped;
const summary = [];

for (const b of BUNDLES) {
  const decl = `var ${b.name} = "`;
  const at = template.indexOf(decl);
  if (at < 0) fail(`在交付件里找不到声明：${decl}`);

  const quote = at + decl.length - 1;
  const endQuote = endOfStringLiteral(template, quote);
  if (endQuote < 0) fail(`${b.name} 的字符串字面量没有闭合`);

  const literal = template.slice(quote, endQuote + 1);
  let value;
  try {
    value = JSON.parse(literal);
  } catch (e) {
    fail(`${b.name} 不是合法的 JS 字符串字面量：${e.message}`);
  }

  // 往返自检：解出来的内容必须能被 JSON.stringify 完还原
  if (JSON.stringify(value) !== literal) {
    fail(`${b.name} 无法无损还原（转义风格与 JSON.stringify 不一致），拒绝拆包`);
  }

  const target = path.join(ROOT, b.file);
  if (fs.existsSync(target) && !force) {
    info(`跳过已存在：${b.file}（要覆盖加 --force）`);
  } else {
    writeUtf8(target, value);
    const lines = value.split('\n').length;
    ok(`${b.file}  ${lines} 行 / ${value.length} 字符`);
  }

  summary.push({ name: b.name, file: b.file, chars: value.length, lines: value.split('\n').length });
  template = template.slice(0, quote) + placeholder(b.name) + template.slice(endQuote + 1);
}

if (fs.existsSync(TEMPLATE) && !force) {
  info(`跳过已存在：src/host.template.user.js（要覆盖加 --force）`);
} else {
  writeUtf8(TEMPLATE, template);
  ok(`src/host.template.user.js  ${template.split('\n').length} 行 / ${template.length} 字符`);
}

const totalLines = summary.reduce((a, s) => a + s.lines, 0);
console.log(`\n拆包完成：${summary.length} 个内嵌块 → ${totalLines} 行可读源码。`);
console.log('下一步：编辑 src/ 下的文件，然后 node tools/bundle.mjs 生成 dist/，node tools/verify.mjs 校验。');
