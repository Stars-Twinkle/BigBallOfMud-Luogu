#!/usr/bin/env node
/**
 * 更新通道验收（联网）—— 验证「检查更新」这条链真能跑通。
 *
 * 它做的事和面板里那颗「检查」按钮**完全一致**：
 *   1. 依次请求 UPDATE_URLS（第一个就是 GitHub Pages）；
 *   2. 用正则从响应里取 @version；
 *   3. 用脚本自己的 cmpVersion 和当前版本比。
 * 区别只是把 GM_xmlhttpRequest 换成 Node 的 fetch，因为我们不在浏览器里。
 *
 * cmpVersion / UPDATE_URLS / 版本号都是从 src/host.template.user.js 里**抽出来的**，
 * 不是抄一份 —— 所以它测的是真代码，改了比较逻辑这里会立刻跟着变。
 *
 * 用法：
 *   node tools/check-update.mjs              用交付件里的当前版本比（应输出「已是最新」）
 *   node tools/check-update.mjs --as 20261027.149   假装自己是旧版（应输出「有新版本」）
 *
 * 注意：这个脚本要联网，所以**不在** npm test 里（那套必须离线可跑）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SHIPPED, readUtf8, fail, ok, info } from './bundle-lib.mjs';

const argv = process.argv.slice(2);
const asIdx = argv.indexOf('--as');
const pretendVersion = asIdx >= 0 ? argv[asIdx + 1] : null;

const src = readUtf8(path.join(ROOT, 'src', 'host.template.user.js'));

/* ---------------- 从模板里抽真代码 ---------------- */
function extractArray(name) {
  const start = src.indexOf(`var ${name} = [`);
  if (start < 0) fail(`模板里找不到 ${name}`);
  const open = src.indexOf('[', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '[') depth++;
    else if (src[i] === ']') {
      depth--;
      // 返回整条声明（含 `var NAME = `），否则求值时数组字面量只是一条表达式
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  fail(`${name} 没闭合`);
}

function extractFn(name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) fail(`模板里找不到 function ${name}`);
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  fail(`function ${name} 没闭合`);
}

const UPDATE_URLS = new Function(`${extractArray('UPDATE_URLS')};\nreturn UPDATE_URLS;`)();
const cmpVersion = new Function(`${extractFn('cmpVersion')}\nreturn cmpVersion;`)();

const shippedVersion = (/\/\/\s*@version\s+(\S+)/.exec(readUtf8(SHIPPED)) || [])[1];
if (!shippedVersion) fail('交付件里读不到 @version');
const current = pretendVersion || shippedVersion;

info(`更新源 ${UPDATE_URLS.length} 个，第一个：${UPDATE_URLS[0]}`);
info(`本地版本：${current}${pretendVersion ? '（用 --as 指定）' : '（交付件）'}`);

/* ---------------- 按脚本的规则逐个试 ---------------- */
let text = null;
let usedUrl = null;
let lastErr = '';
for (const url of UPDATE_URLS) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'dsh-check-update' } });
    const ms = Date.now() - t0;
    if (res.status !== 200) { lastErr = `HTTP ${res.status}`; info(`✗ ${url}  ${lastErr}（${ms}ms）`); continue; }
    const body = await res.text();
    if (!/\/\/\s*@version\s+\S+/.test(body)) { lastErr = '响应里没有 @version'; info(`✗ ${url}  ${lastErr}`); continue; }
    text = body;
    usedUrl = url;
    ok(`${url}  HTTP 200 / ${(body.length / 1024).toFixed(1)} KB / ${ms}ms`);
    break;
  } catch (e) {
    lastErr = e.message;
    info(`✗ ${url}  ${lastErr}`);
  }
}
if (!text) fail(`所有更新源都不可用（最后一个错误：${lastErr}）`);

/* ---------------- 复刻 checkUpdate 的判定 ---------------- */
const m = /\/\/\s*@version\s+(\S+)/.exec(text);
const latest = m[1];
const cmp = cmpVersion(latest, current);

console.log('');
info(`比对：远端 ${latest}  vs  本地 ${current}  →  cmpVersion = ${cmp}`);

if (cmp > 0) {
  ok(`判定「有新版本 ${latest}」—— 面板会显示 "发现 ${latest}"，点它打开安装页`);
  if (!pretendVersion) {
    console.log('');
    info(`提示：本地交付件是 ${shippedVersion}，线上已经 ${latest} 了 —— 说明有人直接改了线上/别的分支。`);
  }
} else {
  ok(`判定「已是最新版本 ${current}」—— 这正是刚发布完应有的结果`);
}

/* ---------------- 附加检查：元数据是否指向同一个通道 ---------------- */
console.log('');
const meta = readUtf8(SHIPPED).slice(0, 2000);
const updateURL = (/\/\/\s*@updateURL\s+(\S+)/.exec(meta) || [])[1];
const downloadURL = (/\/\/\s*@downloadURL\s+(\S+)/.exec(meta) || [])[1];
const connects = [...meta.matchAll(/@connect\s+(\S+)/g)].map((x) => x[1]);

const host = new URL(UPDATE_URLS[0]).hostname;
if (updateURL !== UPDATE_URLS[0]) {
  console.log(`\x1b[33m!\x1b[0m @updateURL（${updateURL}）与脚本自检用的第一个源不一致`);
} else {
  ok(`@updateURL 与自检源一致（${updateURL}）`);
}
if (downloadURL !== UPDATE_URLS[0]) {
  console.log(`\x1b[33m!\x1b[0m @downloadURL（${downloadURL}）与自检源不一致`);
} else {
  ok('@downloadURL 与自检源一致');
}
if (!connects.includes(host)) fail(`@connect 里没有 ${host}，GM_xmlhttpRequest 会直接失败`);
else ok(`@connect 放行了 ${host}（否则面板里的检查会 onerror）`);
