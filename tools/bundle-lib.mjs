/**
 * 拆包/打包共用的定义与工具。
 *
 * 交付件 bigballofmud-luogu-switch.user.js 里有 5 个巨型内嵌字符串（占文件 81.6%）。
 * 它们都是标准的 JS 双引号字面量，且都能被 JSON.stringify 逐字节还原，
 * 所以「拆成源码文件」和「合回单文件」可以做到**字节级往返一致**（tools/verify.mjs 断言这一点）。
 */
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const SHIPPED = path.join(ROOT, 'bigballofmud-luogu-switch.user.js');
export const TEMPLATE = path.join(ROOT, 'src', 'host.template.user.js');
export const DIST = path.join(ROOT, 'dist');

/** 内嵌块：顺序即打包顺序，不要随意调整。 */
export const BUNDLES = [
  { name: 'CSS_MAIN', file: 'src/css/main.css', label: '主站样式（www.luogu.com.cn）' },
  { name: 'CSS_SCHOOL', file: 'src/css/school.css', label: '网校样式（class.luogu.com.cn）' },
  { name: 'PLAYER_HTML', file: 'src/player/player.html', label: '播放器 DOM' },
  { name: 'PLAYER_CSS', file: 'src/player/player.css', label: '播放器样式' },
  { name: 'PLAYER_JS', file: 'src/player/player.js', label: '播放器逻辑' },
];

/**
 * 模板里的占位符写成 `"@@BUNDLE:NAME@@"` —— 仍是一个合法 JS 字符串，
 * 所以 src/host.template.user.js 单独拿去 node --check 也能过。
 */
export const placeholder = (name) => `"@@BUNDLE:${name}@@"`;

/** 扫描一个双引号字符串字面量的结束引号位置（正确处理反斜杠转义）。 */
export function endOfStringLiteral(text, quoteIndex) {
  let i = quoteIndex + 1;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') { i += 2; continue; }
    if (c === '"') return i;
    i++;
  }
  return -1;
}

/** 包一层可读的错误，方便定位到底是哪个块坏了。 */
export function fail(msg) {
  console.error(`\x1b[31m✗ ${msg}\x1b[0m`);
  process.exit(1);
}

export function ok(msg) {
  console.log(`\x1b[32m✓\x1b[0m ${msg}`);
}

export function info(msg) {
  console.log(`\x1b[90m·\x1b[0m ${msg}`);
}

export function readUtf8(p) {
  return fs.readFileSync(p, 'utf8');
}

export function writeUtf8(p, s) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  // 不转换换行、不写 BOM：往返一致的前提
  fs.writeFileSync(p, s, { encoding: 'utf8' });
}

/** 比较两个字符串，返回第一处差异的可读描述。 */
export function firstDiff(a, b) {
  if (a === b) return null;
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  const line = a.slice(0, i).split('\n').length;
  const ctx = (s) => JSON.stringify(s.slice(Math.max(0, i - 40), i + 40));
  return `第 ${line} 行附近偏移 ${i}：\n  期望 ${ctx(a)}\n  实际 ${ctx(b)}`;
}
