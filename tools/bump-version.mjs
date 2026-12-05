#!/usr/bin/env node
/**
 * 版本自增 —— 沿用项目既有约定：`YYYYMMDD.NN`（日期锚点 + 递增序号）。
 *
 * 观察到的历史：日期段冻结在 20261027，序号从 .001 一路涨到 .149。
 * Tampermonkey 的「检查更新」只比字符串大小，所以只要序号在涨就能更新；
 * 但人类读版本号会误判发布日，所以这里两种模式都给了：
 *
 *   node tools/bump-version.mjs            只 +1 序号（保持原日期锚点，与现状一致）
 *   node tools/bump-version.mjs --date     日期段换成今天，序号归 1（重新锚定）
 *   node tools/bump-version.mjs --dry-run  只打印不落盘
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SHIPPED, TEMPLATE, readUtf8, writeUtf8, fail, ok, info } from './bundle-lib.mjs';

const argv = process.argv.slice(2);
const wantDate = argv.includes('--date');
const dry = argv.includes('--dry-run');

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

if (!fs.existsSync(SHIPPED)) fail('找不到交付件');

const src = readUtf8(SHIPPED);
const m = /^(\/\/\s*@version\s+)(\d{8})\.(\d+)\s*$/m.exec(src);
if (!m) fail('交付件里找不到 `// @version YYYYMMDD.NN`');

const [, prefix, anchor, seqStr] = m;
const seq = Number(seqStr);
const today = new Date();
const ymd = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;

const nextAnchor = wantDate ? ymd : anchor;
const nextSeq = wantDate ? 1 : seq + 1;
const next = `${nextAnchor}.${String(nextSeq).padStart(String(seqStr).length, '0')}`;
const before = `${anchor}.${seqStr}`;

info(`版本：${before} → ${next}`);
if (wantDate && anchor !== ymd) info(`日期锚点重新锚定：${anchor} → ${ymd}`);

if (dry) {
  ok('--dry-run：未写盘');
  process.exit(0);
}

const out = src.replace(m[0], `${prefix}${next}`);
writeUtf8(SHIPPED, out);
ok(`已更新 ${path.basename(SHIPPED)} 的 @version`);

/* 交付件头部的 @version 同时存在于 src/host.template.user.js ——
   不同步的话 npm run check 会立刻报「src/ 与交付件不一致」，
   而且差异只在一行，很容易被当成"打包坏了"。 */
if (fs.existsSync(TEMPLATE)) {
  const tpl = readUtf8(TEMPLATE);
  const tplRe = new RegExp(`(//\\s*@version\\s+)${escapeRe(before)}(\\s*)$`, 'm');
  if (tplRe.test(tpl)) {
    writeUtf8(TEMPLATE, tpl.replace(tplRe, `$1${next}$2`));
    ok('已同步 src/host.template.user.js 的 @version');
  } else {
    info('src/host.template.user.js 里没找到同版本号，跳过同步（请自己确认两边是否一致）');
  }
}

info('别忘了：README 里若有写死的大小 / 版本描述，一并核对');
