#!/usr/bin/env node
/**
 * 配色三态的行为测试（不需要浏览器）。
 *
 * 为什么要有这个：配色模式是用户唯一会碰的开关，而它的正确性全在
 * `applyMode()` 怎么组合「data-sl-theme 属性」和「内联 color-scheme」上 ——
 * 这两者一旦错位，表现就是"点了没反应"或"刷新才好"，而且只看代码不容易判断。
 *
 * 做法：从 src/host.template.user.js 里**原样抽出** getMode / applyMode / isDarkNow
 * 三个函数（按大括号配对，不是复制粘贴），套一个最小 DOM 桩跑断言。
 * 所以测的就是真代码，不是它的影子。
 *
 * 覆盖的契约：
 *   1. auto      → 不留 data-sl-theme（main.css 里 `html[data-sl-theme]` 系列靠这一点决定是否生效），
 *                  color-scheme 写成 `light dark` 交给系统；
 *   2. dark/light → 落 data-sl-theme + 内联 color-scheme 写成同值，系统配色不得覆盖；
 *   3. 每个模式都必须写确定的内联 color-scheme —— 这是"洛谷不参与决定配色"的机制；
 *   4. 旧值 `native`（已移除的第四态）与任何脏数据都回落成 auto。
 *
 * 用法：node tools/test-modes.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, fail, ok, info } from './bundle-lib.mjs';

const SRC = fs.readFileSync(path.join(ROOT, 'src', 'host.template.user.js'), 'utf8');

function extractFn(name) {
  const start = SRC.indexOf(`function ${name}(`);
  if (start < 0) fail(`宿主模板里找不到 function ${name}`);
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

const code = ['getMode', 'applyMode', 'isDarkNow'].map(extractFn).join('\n\n');

/* ------------------------------------------------------------------ */
/* 最小 DOM 桩                                                         */
/* ------------------------------------------------------------------ */
function makeRoot() {
  const attrs = new Map();
  const styleMap = new Map();
  return {
    attrs,
    styleMap,
    style: {
      setProperty: (k, v) => styleMap.set(k, v),
      removeProperty: (k) => styleMap.delete(k),
      getPropertyValue: (k) => (styleMap.has(k) ? styleMap.get(k) : ''),
      get colorScheme() { return styleMap.get('color-scheme') ?? ''; },
    },
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    setAttribute: (k, v) => attrs.set(k, String(v)),
    removeAttribute: (k) => attrs.delete(k),
  };
}

/** 跑一次：给定「已存的模式」和「系统是否深色」，返回 applyMode 之后的状态。 */
function scenario(stored, systemDark) {
  const root = makeRoot();
  const store = new Map();
  if (stored !== undefined) store.set('sl-theme-mode', stored);

  const factory = new Function(
    'MODES', 'MODE_KEY', 'root', 'document', 'window', 'lsGet',
    `${code}\nreturn { getMode, applyMode, isDarkNow };`,
  );

  const MODES = ['auto', 'dark', 'light'];
  const api = factory(
    MODES,
    'sl-theme-mode',
    root,
    { documentElement: root },
    { matchMedia: (q) => ({ matches: q.includes('dark') ? systemDark : false }) },
    (k, dflt) => (store.has(k) ? store.get(k) : dflt),
  );

  const resolved = api.getMode();
  api.applyMode(resolved);
  return {
    stored: stored === undefined ? '(未存)' : stored,
    system: systemDark ? '深色' : '浅色',
    resolved,
    attr: root.getAttribute('data-sl-theme'),
    colorScheme: root.styleMap.has('color-scheme') ? root.styleMap.get('color-scheme') : '(无)',
    isDark: api.isDarkNow(),
  };
}

/* ------------------------------------------------------------------ */
/* 跑场景 + 断言                                                       */
/* ------------------------------------------------------------------ */
const cases = [
  { stored: undefined, systemDark: false },
  { stored: undefined, systemDark: true },
  { stored: 'native', systemDark: true },    // 已移除的第四态，旧用户身上还会有
  { stored: 'native', systemDark: false },
  { stored: 'dark', systemDark: false },
  { stored: 'light', systemDark: true },     // 显式浅色 + 系统深色：系统不许赢
  { stored: 'auto', systemDark: true },
  { stored: 'garbage', systemDark: false },
];
const rows = cases.map((c) => scenario(c.stored, c.systemDark));
console.table(rows);

const problems = [];
const eq = (actual, expected, msg) => {
  if (actual !== expected) problems.push(`${msg}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
};

const byKey = (stored, dark) => rows.find((r) => r.stored === (stored ?? '(未存)') && r.system === (dark ? '深色' : '浅色'));

eq(byKey(undefined, false).resolved, 'auto', '新用户（系统浅色）默认 auto');
eq(byKey(undefined, true).resolved, 'auto', '新用户（系统深色）默认 auto');

eq(byKey('native', true).resolved, 'auto', '旧值 native 必须回落成 auto（系统深色）');
eq(byKey('native', true).attr, null, 'auto 模式不留 data-sl-theme');
eq(byKey('native', true).isDark, true, 'auto + 系统深色 → isDark=true');

eq(byKey('dark', false).resolved, 'dark', '显式 dark 被保留');
eq(byKey('dark', false).attr, 'dark', 'dark 模式要落 data-sl-theme');
eq(byKey('dark', false).colorScheme, 'dark', 'dark 模式要写内联 color-scheme');
eq(byKey('dark', false).isDark, true, 'dark → isDark=true');

eq(byKey('light', true).attr, 'light', 'light 模式要落 data-sl-theme');
eq(byKey('light', true).colorScheme, 'light', 'light 模式要写内联 color-scheme');
eq(byKey('light', true).isDark, false, '显式 light + 系统深色 → isDark 必须为 false');

eq(byKey('auto', true).attr, null, 'auto 不带 data-sl-theme');
eq(byKey('garbage', false).resolved, 'auto', '脏数据回落 auto');

// 每个模式都必须把 color-scheme 写成确定值 —— 这就是"洛谷不参与决定配色"的机制
for (const r of rows) {
  if (r.colorScheme === '(无)') problems.push(`${r.resolved} 模式没有写内联 color-scheme（洛谷的内联值会重新生效）`);
}

if (problems.length) {
  problems.forEach((p) => console.log(`\x1b[31m✗\x1b[0m ${p}`));
  fail(`${problems.length} 项断言失败`);
}
ok(`配色三态行为正确（${rows.length} 个场景）：旧 native 回落 auto，每个模式都钉住了 color-scheme`);
info('这个测试抽的是模板里的真代码，改了 applyMode 记得重跑');
