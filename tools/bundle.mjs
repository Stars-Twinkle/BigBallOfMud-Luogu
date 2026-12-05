#!/usr/bin/env node
/**
 * 打包：src/ → 单文件油猴脚本
 *
 * 把 src/host.template.user.js 里的 "@@BUNDLE:NAME@@" 占位符换回
 * src/ 下对应文件的全文（JSON.stringify 编码，与手写转义逐字节等价）。
 *
 * 用法：
 *   node tools/bundle.mjs                 → 写 dist/bigballofmud-luogu-switch.user.js
 *   node tools/bundle.mjs --out <path>    → 写到指定路径
 *   node tools/bundle.mjs --in-place      → 直接写回仓库根的那个交付件（发布前才用）
 *   node tools/bundle.mjs --check         → 只在内存里比对：src/ 重建结果是否与交付件一致
 *
 * --check 不写任何文件；不一致时打印第一处差异并以非 0 退出。
 */
import path from 'node:path';
import fs from 'node:fs';
import {
  ROOT, SHIPPED, TEMPLATE, DIST, BUNDLES, placeholder,
  readUtf8, writeUtf8, firstDiff, fail, ok, info,
} from './bundle-lib.mjs';

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const opt = (f, dflt) => {
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};

if (!fs.existsSync(TEMPLATE)) fail('缺少 src/host.template.user.js —— 先跑 node tools/unbundle.mjs');

let out = readUtf8(TEMPLATE);
let injected = 0;

for (const b of BUNDLES) {
  const ph = placeholder(b.name);
  const src = path.join(ROOT, b.file);
  if (!fs.existsSync(src)) fail(`缺少源码文件：${b.file}`);
  const content = readUtf8(src);

  // 占位符在模板里应恰好出现一次（作为 var NAME = "…" 的值）
  const count = out.split(ph).length - 1;
  if (count !== 1) fail(`占位符 ${ph} 在模板里出现 ${count} 次（期望 1 次）`);

  out = out.replace(ph, () => JSON.stringify(content));
  injected++;
}

info(`注入 ${injected} 个内嵌块，产物 ${out.length} 字符 / ${out.split('\n').length} 行`);

if (has('--check')) {
  const shipped = readUtf8(SHIPPED);
  const diff = firstDiff(shipped, out);
  if (diff) {
    fail(`src/ 重建结果与交付件不一致：\n${diff}`);
  }
  ok('src/ 与交付件逐字节一致（往返校验通过）');
  process.exit(0);
}

const target = has('--in-place') ? SHIPPED : path.resolve(ROOT, opt('--out', path.join(DIST, 'bigballofmud-luogu-switch.user.js')));
writeUtf8(target, out);
const bytes = Buffer.byteLength(out, 'utf8');
ok(`已写出 ${path.relative(ROOT, target)} (${(bytes / 1024).toFixed(1)} KB)`);

if (has('--in-place')) {
  info('记得同步 @version：node tools/bump-version.mjs');
}
