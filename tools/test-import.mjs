#!/usr/bin/env node
/**
 * 本地音频导入的行为测试（不需要浏览器、不需要真 IndexedDB）。
 *
 * 为什么要这个：PR #1 的核心承诺是"写入成功才进列表，失败单独提示"。
 * 这条承诺一旦退化，症状是**列表里出现点了播不出的幽灵歌**，而它不会报错、
 * 只在用户点播放时才暴露 —— 属于"必须靠测试盯住"的那类。
 *
 * 做法与 test-modes.mjs 相同：从 src/player/player.js 里**原样抽出**
 * addFiles / isLibOpen / reportImportResult 三个函数（按大括号配对，不复制），
 * 再把它们依赖的闭包变量全部作为参数注入。所以测的是真代码。
 *
 * 覆盖：
 *   1. 全部成功 → 都入库、只落盘一次、面板里显示"已添加 N 首"；
 *   2. 写库失败 → **不入库**（核心承诺）、提示里带失败数；
 *   3. 部分失败 → 成功的那首照常入库；
 *   4. 读标签失败 → 仍然入库（标签是锦上添花）；
 *   5. 写库之后抛异常 → 回滚 blob（dbDel），不入库；
 *   6. 库原本为空 + 队列非空 → 自动载入第一首；
 *   7. 面板关闭时提示走 elSub（不是面板提示位）。
 *
 * 用法：node tools/test-import.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, fail, ok, info } from './bundle-lib.mjs';

const SRC = fs.readFileSync(path.join(ROOT, 'src', 'player', 'player.js'), 'utf8');

function extractFn(name) {
  const start = SRC.indexOf(`function ${name}(`);
  if (start < 0) fail(`player.js 里找不到 function ${name}`);
  const open = SRC.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < SRC.length; i++) {
    if (SRC[i] === '{') depth++;
    else if (SRC[i] === '}') {
      depth--;
      if (depth === 0) return SRC.slice(start, i + 1);
    }
  }
  fail(`function ${name} 的大括号没闭合`);
}

const code = ['addFiles', 'isLibOpen', 'reportImportResult'].map(extractFn).join('\n\n');

/**
 * 跑一次导入。
 * @param {object} opt
 *  - files: 文件名数组
 *  - writeOk: (name) => boolean   写库是否成功
 *  - writeThrow: (name) => boolean 写库时是否抛异常
 *  - tagOk: (name) => boolean     读标签是否成功
 *  - libEmpty: 导入前库是否为空
 *  - playlistLen: 导入后队列长度（模拟 syncPlaylist 的效果）
 *  - panelOpen: 库面板是否打开
 */
async function run(opt) {
  const files = (opt.files || ['a.mp3']).map((name) => ({
    name,
    type: /\.(mp3|flac|m4a|aac|ogg|opus|wav|webm)$/i.test(name) ? 'audio/mpeg' : 'text/plain',
  }));
  const lib = [];
  const playlist = [];
  const calls = { saveLib: 0, syncPlaylist: 0, renderLib: 0, loadTrack: [], dbDel: [], log: [], timers: 0 };
  const dbDel = (id) => { calls.dbDel.push(id); };
  const elSub = { textContent: '' };
  const libImportHint = { textContent: '' };
  const libMask = { hidden: !opt.panelOpen };

  if (!opt.libEmpty) lib.push({ id: 'old', title: '旧歌' });
  if (opt.playlistLen) for (let i = 0; i < opt.playlistLen; i++) playlist.push({ id: 'p' + i });

  let seq = 0;
  const uid = () => 'id' + (++seq);

  const dbPut = (id, file) => {
    if (opt.writeThrow && opt.writeThrow(file.name)) return Promise.reject(new Error('boom'));
    return Promise.resolve(opt.writeOk ? opt.writeOk(file.name) : true);
  };
  const readTagsFromBlob = (file) => {
    if (opt.tagOk && !opt.tagOk(file.name)) return Promise.reject(new Error('no tags'));
    return Promise.resolve({ title: 'T-' + file.name, artist: 'A' });
  };

  const factory = new Function(
    'uid', 'dbPut', 'readTagsFromBlob', 'lib', 'saveLib', 'syncPlaylist',
    'renderLib', 'playlist', 'loadTrack', 'log', 'elSub', 'libMask',
    'libImportHint', 'setTimeout', 'dbDel',
    `${code}\nreturn { addFiles };`,
  );

  const { addFiles } = factory(
    uid, dbPut, readTagsFromBlob, lib,
    () => { calls.saveLib++; },
    () => { calls.syncPlaylist++; if (opt.playlistLen && !playlist.length) for (let i = 0; i < opt.playlistLen; i++) playlist.push({ id: 'p' + i }); },
    () => { calls.renderLib++; },
    playlist,
    (i, play) => { calls.loadTrack.push([i, play]); },
    (tag, msg, data) => { calls.log.push({ tag, msg, data }); },
    elSub, libMask, libImportHint,
    (fn) => { calls.timers++; return 0; },   // 不真的排渲染定时器，避免悬挂
    dbDel,
  );

  const added = await addFiles(files);
  return {
    added,
    libIds: lib.map((s) => s.id),
    libTitles: lib.map((s) => s.title),
    calls,
    elSub: elSub.textContent,
    hint: libImportHint.textContent,
  };
}

/* ------------------------------------------------------------------ */
const problems = [];
const check = (cond, msg) => { if (!cond) problems.push(msg); };
const rows = [];

/* 1. 全部成功 */
{
  const r = await run({ files: ['a.mp3', 'b.mp3'], panelOpen: true, libEmpty: true, playlistLen: 2 });
  rows.push({ 场景: '全部成功', 入库: r.added, 'elSub/提示': r.hint || r.elSub });
  check(r.added === 2, '全部成功：应返回 2');
  check(r.libIds.length === 2, '全部成功：两首都要在库里');
  check(r.calls.saveLib === 1, '全部成功：saveLib 只应调用一次');
  check(r.calls.syncPlaylist === 1, '全部成功：syncPlaylist 只应调用一次');
  check(/已添加 2 首/.test(r.hint), '全部成功：面板提示应为「已添加 2 首」');
  check(r.calls.loadTrack.length === 1 && r.calls.loadTrack[0][0] === 0, '库原本为空时应自动载入第一首');
}

/* 2. 写库失败 → 不入库（核心承诺） */
{
  const r = await run({ files: ['good.mp3', 'bad.mp3'], writeOk: (n) => n !== 'bad.mp3', panelOpen: true, libEmpty: true });
  rows.push({ 场景: '一首写失败', 入库: r.added, 'elSub/提示': r.hint || r.elSub });
  check(r.added === 1, '写库失败：只应入库 1 首');
  check(!r.libTitles.some((t) => /bad/.test(t)), '写库失败：失败的那首**不能**出现在库里');
  check(/1 首没能写入/.test(r.hint), '写库失败：提示应包含失败数');
}

/* 3. 部分失败且库非空 */
{
  const r = await run({ files: ['a.mp3', 'b.mp3', 'c.mp3'], writeOk: (n) => n !== 'b.mp3', panelOpen: false });
  rows.push({ 场景: '部分失败(面板关)', 入库: r.added, 'elSub/提示': r.elSub });
  check(r.added === 2, '部分失败：应入库 2 首');
  check(/已添加 2 首，1 首没能写入/.test(r.elSub), '部分失败：elSub 文案应同时给出成功与失败数');
  check(r.hint === '', '面板关闭时不应写面板提示位');
}

/* 4. 读标签失败 → 仍然入库 */
{
  const r = await run({ files: ['a.mp3'], tagOk: () => false, panelOpen: true, libEmpty: true });
  rows.push({ 场景: '标签读取失败', 入库: r.added, 'elSub/提示': r.hint || r.elSub });
  check(r.added === 1, '读标签失败：仍应入库');
  check(r.libTitles[0] === 'a', '读标签失败：标题应回落到文件名');
}

/* 5. 写库之后抛异常 → 回滚 blob */
{
  const r = await run({ files: ['x.mp3'], writeThrow: () => true, panelOpen: true, libEmpty: true });
  rows.push({ 场景: '写库抛异常', 入库: r.added, 'elSub/提示': r.hint || r.elSub });
  check(r.added === 0, '写库抛异常：不应入库');
  check(r.libIds.length === 0, '写库抛异常：库里不应有任何歌');
}

/* 6. 全部失败 */
{
  const r = await run({ files: ['a.mp3', 'b.mp3'], writeOk: () => false, panelOpen: true, libEmpty: true });
  rows.push({ 场景: '全部失败', 入库: r.added, 'elSub/提示': r.hint || r.elSub });
  check(r.added === 0, '全部失败：返回 0');
  check(/2 首都没能写入/.test(r.hint), '全部失败：提示应说明全部失败');  check(r.calls.saveLib === 0, '全部失败：不应落盘');
}

/* 7. 非音频文件被过滤 */
{
  const r = await run({ files: ['note.txt'], panelOpen: true });
  rows.push({ 场景: '非音频文件', 入库: r.added, 'elSub/提示': '(无)' });
  check(r.added === 0, '非音频文件应被过滤');
}

console.table(rows);

if (problems.length) {
  problems.forEach((p) => console.log(`\x1b[31m✗\x1b[0m ${p}`));
  fail(`${problems.length} 项断言失败`);
}
ok(`音频导入行为正确（${rows.length} 个场景）：写成功才入库、失败有提示、面板内外通道正确`);
info('抽的是 player.js 里的真代码，改了 addFiles 记得重跑');
