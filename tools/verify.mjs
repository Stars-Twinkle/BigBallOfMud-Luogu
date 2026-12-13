#!/usr/bin/env node
/**
 * 交付件体检 —— 把 README 里口头承诺的「项目铁律」变成可执行的断言。
 *
 * 背景：README 提到仓库内部原有一整套校验脚本与证据记录（evidence/、build_userscript.mjs、
 * build_player_bundle.mjs），但那些都不随仓库发布（当前 main 只有 3 个文件）。
 * 这个脚本按 README 与源码注释里明确写下的约束，重建了一份可运行的检查。
 *
 * 设计原则：**先剥注释再断言**。样式里大量注释在解释「为什么不用 data-v-*」「为什么不写
 * color: … !important」，直接正则会把这些说明本身当成违规 —— 那是误报，比漏报更糟。
 *
 * 用法：node tools/verify.mjs [--quiet]
 * 退出码 0 = 无失败项；1 = 有失败项。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  ROOT, SHIPPED, BUNDLES, endOfStringLiteral, readUtf8, ok,
} from './bundle-lib.mjs';

const QUIET = process.argv.includes('--quiet');
const results = [];
const pass = (name, detail = '') => results.push({ level: 'ok', name, detail });
const warn = (name, detail = '') => results.push({ level: 'warn', name, detail });
const info = (name, detail = '') => results.push({ level: 'info', name, detail });
const bad = (name, detail = '') => results.push({ level: 'fail', name, detail });

/* ------------------------------------------------------------------ */
/* 工具：剥掉 CSS 注释（保留字符串字面量）                              */
/* ------------------------------------------------------------------ */
function stripCssComments(css) {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const c = css[i];
    if (c === '"' || c === "'") {
      const q = c;
      out += c; i++;
      while (i < css.length) {
        if (css[i] === '\\') { out += css.slice(i, i + 2); i += 2; continue; }
        out += css[i];
        if (css[i] === q) { i++; break; }
        i++;
      }
      continue;
    }
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end < 0) break;
      // 用换行占位，保持行号不变，方便报错定位
      const removed = css.slice(i, end + 2);
      out += '\n'.repeat((removed.match(/\n/g) || []).length);
      i = end + 2;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 工具：取出第一段 :root{…}（按注释剥离后的版本比较声明）              */
/* ------------------------------------------------------------------ */
function firstRootBlock(css) {
  const i = css.indexOf(':root');
  if (i < 0) return null;
  const start = css.indexOf('{', i);
  if (start < 0) return null;
  let depth = 0;
  for (let j = start; j < css.length; j++) {
    if (css[j] === '{') depth++;
    else if (css[j] === '}') {
      depth--;
      if (depth === 0) return css.slice(i, j + 1);
    }
  }
  return null;
}

/** 把声明块拆成「属性: 值」的规范化集合，用于忽略注释与排版比较。 */
function declarationsOf(rootBlock) {
  const body = rootBlock.slice(rootBlock.indexOf('{') + 1, rootBlock.lastIndexOf('}'));
  const decls = [];
  for (const raw of body.split(';')) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    decls.push(line);
  }
  return decls;
}

/* ------------------------------------------------------------------ */
/* 0. 交付件                                                           */
/* ------------------------------------------------------------------ */
if (!fs.existsSync(SHIPPED)) {
  console.error('找不到交付件 bigballofmud-luogu-switch.user.js');
  process.exit(1);
}
const shipped = readUtf8(SHIPPED);
/** 体积一律按 UTF-8 字节算 —— 交付件里大量中文注释，字符数会比字节数小 20% 以上，
 *  拿字符数去对 README 的 "NNN KB" 会得出错误结论（曾经就这样误判过 835 KB 那条）。 */
const kb = (s) => Buffer.byteLength(s, 'utf8') / 1024;
pass('交付件存在', `${kb(shipped).toFixed(1)} KB / ${shipped.split('\n').length} 行`);

/* ------------------------------------------------------------------ */
/* 1. 拆出 5 个内嵌块（同时验证无损往返）                               */
/* ------------------------------------------------------------------ */
const blocks = {};
for (const b of BUNDLES) {
  const decl = `var ${b.name} = "`;
  const at = shipped.indexOf(decl);
  if (at < 0) { bad(`内嵌块 ${b.name} 缺失`); continue; }
  const quote = at + decl.length - 1;
  const endQuote = endOfStringLiteral(shipped, quote);
  if (endQuote < 0) { bad(`内嵌块 ${b.name} 未闭合`); continue; }
  const literal = shipped.slice(quote, endQuote + 1);
  let value;
  try { value = JSON.parse(literal); } catch (e) { bad(`${b.name} 转义非法`, e.message); continue; }
  if (JSON.stringify(value) !== literal) bad(`${b.name} 无法被 JSON.stringify 逐字节还原`);
  blocks[b.name] = value;
  pass(`内嵌块 ${b.name}`, `${value.split('\n').length} 行 / ${kb(value).toFixed(1)} KB`);
}

const { CSS_MAIN: main, CSS_SCHOOL: school } = blocks;
const { PLAYER_HTML: pHtml, PLAYER_CSS: pCss, PLAYER_JS: pJs } = blocks;
const mainCode = main ? stripCssComments(main) : '';
const schoolCode = school ? stripCssComments(school) : '';

/* ------------------------------------------------------------------ */
/* 2. 元数据                                                            */
/* ------------------------------------------------------------------ */
const metaEnd = shipped.indexOf('// ==/UserScript==');
const meta = shipped.slice(0, metaEnd < 0 ? shipped.indexOf('*/') + 2 : metaEnd);
const grabAll = (k) => {
  const re = new RegExp(`//\\s*@${k}\\s+(.+)`, 'g');
  return [...meta.matchAll(re)].map((m) => m[1].trim());
};
const grab = (k) => grabAll(k)[0] ?? null;

const version = grab('version');
if (!version) bad('@version 缺失');
else {
  const m = /^(\d{8})\.(\d+)$/.exec(version);
  if (!m) bad('@version 不是 YYYYMMDD.NN 形式', version);
  else {
    pass('@version 格式', version);
    const tag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    if (m[1] < tag) {
      info('@version 日期段是固定锚点',
        `${m[1]} < 今天 ${tag} —— 序号 .${m[2]} 在涨，Tampermonkey 比字符串大小，不影响更新`);
    }
  }
}

for (const k of ['name', 'namespace', 'updateURL', 'downloadURL', 'description', 'license']) {
  if (!grab(k)) warn(`@${k} 缺失`);
}

const runAt = grab('run-at');
if (runAt !== 'document-start') bad('@run-at 必须是 document-start', runAt || '(空)');
else pass('@run-at', 'document-start（早于 Stylus，首屏不闪）');

const matches = grabAll('match');
if (!matches.some((m) => m.includes('www.luogu.com.cn'))) bad('@match 缺主站');
if (!matches.some((m) => m.includes('class.luogu.com.cn'))) bad('@match 缺网校');
pass('@match', matches.join('  '));

const grants = new Set(grabAll('grant'));
for (const g of ['GM_getValue', 'GM_setValue', 'GM_xmlhttpRequest', 'GM_setClipboard', 'GM_cookie', 'unsafeWindow']) {
  if (!grants.has(g)) warn(`@grant 缺 ${g}`, '对应功能会静默降级');
}
pass('@grant', [...grants].join(', '));

// 脚本里用到的每个 GM_* 都必须有 @grant
const usedGM = new Set([...shipped.matchAll(/\bGM_\w+/g)].map((m) => m[0]));
const missingGrant = [...usedGM].filter((g) => !grants.has(g) && g !== 'GM_info' && g !== 'GM');
if (missingGrant.length) warn('脚本用到但未 @grant', missingGrant.join(', '));
else pass('GM_* 调用与 @grant 一致');

// @connect 覆盖脚本里出现的所有外部域名
const connects = grabAll('connect').map((c) => c.trim());
const hostFromUrl = (u) => {
  try { return new URL(u).hostname; } catch { return null; }
};
const urls = [...shipped.matchAll(/https?:\/\/[^\s"'`)]+/g)].map((m) => m[0]);
const externalHosts = new Set(
  urls.map(hostFromUrl).filter(Boolean).filter((h) => !/(^|\.)luogu\.com\.cn$/.test(h)),
);
const uncovered = [...externalHosts].filter(
  (h) => !connects.some((c) => c === '*' || h === c || h.endsWith(`.${c}`) || c.endsWith(`.${h}`)),
);
if (uncovered.length) {
  info('@connect 未覆盖的外部域名', uncovered.join(', ') + '（只有经 GM_xmlhttpRequest 访问时才需要）');
} else {
  pass('@connect 覆盖外部域名', `${externalHosts.size} 个`);
}

/* ------------------------------------------------------------------ */
/* 3. 样式铁律（全部在剥注释后的文本上断言）                            */
/* ------------------------------------------------------------------ */
function cssChecks(name, raw, code) {
  if (!raw) return;
  const open = (code.match(/\{/g) || []).length;
  const close = (code.match(/\}/g) || []).length;
  if (open !== close) bad(`${name} 花括号不配对`, `{ × ${open}  } × ${close}`);
  else pass(`${name} 花括号配对`, `${open} 组`);

  const dv = code.match(/data-v-[0-9a-f]+/g);
  if (dv) bad(`${name} 用了 data-v-* 哈希`, `${new Set(dv).size} 种 —— 洛谷重新构建即失效`);
  else pass(`${name} 未使用 data-v-* 哈希`);

  // 允许 background-color / border-color / --xxx-color，只禁「color: … !important」本身
  const ci = code.match(/(?:^|[;{}\s])color\s*:[^;}]*!\s*important/gim);
  if (ci) bad(`${name} 出现 color: … !important`, `${ci.length} 处 —— 违反「不靠 !important 压文字色」的铁律`);
  else pass(`${name} 未出现 color: … !important`);

  if (/\{\{\s*\w+\s*\}\}/.test(code)) bad(`${name} 残留 Stylus 占位符`);
  else pass(`${name} 无 Stylus 占位符残留`);

  const moz = (code.match(/@-moz-document/g) || []).length;
  if (moz) bad(`${name} 含 @-moz-document`, `${moz} 处 —— 原生 <style> 会整块忽略，样式等于没注入`);
  else pass(`${name} 不含 @-moz-document`);

  if (!/light-dark\(/.test(code)) warn(`${name} 没用到 light-dark()`);
  else pass(`${name} 使用 light-dark()`);

  // 玻璃变量必须集中在令牌层，避免散落写死（README「不再散落写死的百分比」）
  const lgs = [...new Set(code.match(/--lg-[a-z-]+/g) || [])];
  pass(`${name} 引用 --lg-* 变量`, `${lgs.length} 个`);

  // 未闭合的注释会让后面整段样式失效，最隐蔽
  if (/\/\*(?![\s\S]*?\*\/)/.test(code)) warn(`${name} 存在未闭合注释`);

  const bytes = kb(raw);
  info(`${name} 体积`, `${bytes.toFixed(1)} KB`);
}

cssChecks('CSS_MAIN', main, mainCode);
cssChecks('CSS_SCHOOL', school, schoolCode);

/* ------------------------------------------------------------------ */
/* 3.5 「编者须知」里的硬规则                                          */
/* ------------------------------------------------------------------ */
/* 这批规则来自项目早期的样式源 bigballofmud-luogu.user.css（7,091 行，
   末版在提交 01baa32，2026-10-26 单文件化时被删）。它的开头有一份
   「编者须知 12 条」，每条都是踩过的坑，并写明"校验脚本会强制其中大半"。
   这里把能确定判定的几条落地 —— 原来的 check_purecss.mjs（240+ 条断言）
   已经不在了，但规则本身还在，可以重建。 */
function editorRuleChecks(name, code) {
  if (!code) return;

  // 规则 2：禁止 transform（悬停位移一律用 translate / scale 属性）。
  //   洛谷用 transform 做弹窗居中，覆盖它会让弹窗"往右下跑再被弹回"。
  //   注意排除 transform-origin / will-change / transition-property 里的字样。
  const tf = [];
  for (const m of code.matchAll(/(?:^|[;{\s])transform\s*:\s*([^;}]*)/g)) {
    tf.push({ value: m[1].trim(), line: code.slice(0, m.index).split('\n').length });
  }
  if (tf.length) {
    // 允许不带位移语义的合成层提示（translateZ(0) 之类），但要指出来让人确认
    const suspicious = tf.filter((t) => /translate|rotate|scale|skew|matrix/i.test(t.value));
    if (suspicious.length) {
      warn(`${name} 出现 transform`, suspicious.map((t) => `第 ${t.line} 行 ${t.value}`).join('；') +
        ' —— 规则 2 要求位移用 translate / scale 属性，transform 会覆盖洛谷自己的定位');
    } else {
      info(`${name} 出现 transform（非位移，需人工确认）`,
        tf.map((t) => `第 ${t.line} 行 ${t.value}`).join('；'));
    }
  } else {
    pass(`${name} 未使用 transform`, '位移交给 translate / scale 属性（规则 2）');
  }

  // 规则 8：圆括号要平衡；选择器列表不许以逗号结尾（`, )` 会让整条 :is() 被丢弃）
  const openP = (code.match(/\(/g) || []).length;
  const closeP = (code.match(/\)/g) || []).length;
  if (openP !== closeP) bad(`${name} 圆括号不配对`, `( × ${openP}  ) × ${closeP}`);
  else pass(`${name} 圆括号配对`, `${openP} 组`);

  const trailing = [...code.matchAll(/,\s*\)/g)].map((m) => code.slice(0, m.index).split('\n').length);
  if (trailing.length) {
    bad(`${name} 选择器列表以逗号结尾`, `第 ${trailing.slice(0, 5).join('、')} 行 —— 整条 :is() 会被浏览器丢弃`);
  } else {
    pass(`${name} 无逗号结尾的选择器列表`);
  }

  // 规则 9：:has() 必须单独成条 —— 真正的风险是「:has 与普通选择器混在同一个列表里」：
  //   遇到不支持 :has() 的浏览器/解析器时，整条列表会被判为无效，连普通成员一起丢掉。
  //   每个成员自己都带 :has() 的列表（例如 .a:has(x), .b:has(x)）是合规的，不算混写。
  const mixed = [];
  for (const block of code.split('{')) {
    if (!/:has\(/.test(block)) continue;
    const prelude = block.slice(block.lastIndexOf('}') + 1);
    // 按括号外的逗号切成列表项
    const items = [];
    let depth = 0;
    let cur = '';
    for (const ch of prelude) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { items.push(cur); cur = ''; continue; }
      cur += ch;
    }
    items.push(cur);
    const withHas = items.filter((s) => /:has\(/.test(s)).length;
    if (withHas > 0 && withHas < items.length) {
      mixed.push(prelude.trim().split('\n')[0].trim().slice(0, 60));
    }
  }
  if (mixed.length) {
    warn(`${name} 的 :has() 与普通选择器混写`, `${mixed.length} 处 —— 规则 9 要求单独成条，例如「${mixed[0]}」`);
  } else {
    pass(`${name} 的 :has() 未与普通选择器混写`, '规则 9');
  }
}

editorRuleChecks('CSS_MAIN', mainCode);
editorRuleChecks('CSS_SCHOOL', schoolCode);

/* ------------------------------------------------------------------ */
/* 4. 两份令牌层：声明必须完全一致                                     */
/* ------------------------------------------------------------------ */
const rootMainRaw = main ? firstRootBlock(main) : null;
const rootSchoolRaw = school ? firstRootBlock(school) : null;
const rootMain = main ? firstRootBlock(mainCode) : null;
const rootSchool = school ? firstRootBlock(schoolCode) : null;

if (!rootMain || !rootSchool) {
  bad('两份令牌层无法提取', '找不到 :root{…}');
} else {
  const dm = declarationsOf(rootMain);
  const ds = declarationsOf(rootSchool);
  const onlyM = dm.filter((d) => !ds.includes(d));
  const onlyS = ds.filter((d) => !dm.includes(d));
  if (onlyM.length || onlyS.length) {
    bad('令牌层声明不一致',
      `主站独有 ${onlyM.length} 条 / 网校独有 ${onlyS.length} 条：` +
      [...onlyM.slice(0, 3), ...onlyS.slice(0, 3)].join(' | '));
  } else {
    pass('令牌层声明逐条一致', `${dm.length} 条声明`);
    if (rootMainRaw !== rootSchoolRaw) {
      info('令牌层注释不同（声明一致）', '主站那份多了解释性注释，不影响渲染');
    }
  }
}

/* ------------------------------------------------------------------ */
/* 5. 播放器捆绑                                                       */
/* ------------------------------------------------------------------ */
if (pHtml) {
  const open = (pHtml.match(/<div\b/g) || []).length;
  const close = (pHtml.match(/<\/div>/g) || []).length;
  if (open !== close) warn('PLAYER_HTML 的 div 开闭数不等', `<div> × ${open}  </div> × ${close}`);
  else pass('PLAYER_HTML div 配对', `${open} 个`);
  if (!/id="bom-player"/.test(pHtml)) bad('PLAYER_HTML 缺 #bom-player 根节点');
  else pass('PLAYER_HTML 有 #bom-player 根节点');
}
if (pCss) {
  const open = (pCss.match(/\{/g) || []).length;
  const close = (pCss.match(/\}/g) || []).length;
  if (open !== close) bad('PLAYER_CSS 花括号不配对', `{ × ${open}  } × ${close}`);
  else pass('PLAYER_CSS 花括号配对', `${open} 组`);
  if (/--lg-/.test(pCss)) bad('PLAYER_CSS 改动了 --lg-* 变量', '会污染洛谷主题变量');
  else pass('PLAYER_CSS 只用 --bpl-* 前缀');
}
if (pJs) {
  if (/^\s*(import|export)\s/m.test(pJs)) bad('PLAYER_JS 含 ESM 语法', 'new Function 执行会语法错误');
  else pass('PLAYER_JS 无 ESM 语法（new Function 可用）');
  if (!/window\.__bomPlayer\s*=/.test(pJs)) bad('PLAYER_JS 未暴露 window.__bomPlayer');
  else pass('PLAYER_JS 暴露 window.__bomPlayer');
  // 宿主必须用 new Function 执行播放器，且通过 unsafeWindow 派发路由事件
  if (!/new Function\(PLAYER_JS\)/.test(shipped)) bad('宿主未用 new Function(PLAYER_JS) 执行播放器');
  else pass('宿主用 new Function(PLAYER_JS) 执行播放器');
  if (!/bom-route-change/.test(shipped)) warn('宿主没派发 bom-route-change');
  else pass('宿主派发 bom-route-change 路由事件');
}

/* ------------------------------------------------------------------ */
/* 6. 语法检查（宿主 + 播放器）                                        */
/* ------------------------------------------------------------------ */
const tmp = path.join(ROOT, '.verify-tmp');
fs.mkdirSync(tmp, { recursive: true });
const nodeCheck = (label, file) => {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    pass(`${label} 语法检查`);
  } catch (e) {
    bad(`${label} 语法错误`, String(e.stderr || e.message).split('\n').slice(0, 4).join(' ').trim());
  }
};
try {
  const shippedFile = path.join(tmp, 'shipped.user.js');
  fs.writeFileSync(shippedFile, shipped, 'utf8');
  nodeCheck('交付件整体', shippedFile);
  if (pJs) {
    const f = path.join(tmp, 'player.js');
    fs.writeFileSync(f, pJs, 'utf8');
    nodeCheck('PLAYER_JS', f);
  }
  const tplPath = path.join(ROOT, 'src', 'host.template.user.js');
  if (fs.existsSync(tplPath)) nodeCheck('host 模板', tplPath);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

/* ------------------------------------------------------------------ */
/* 6.5 死代码痕迹                                                      */
/* ------------------------------------------------------------------ */
// 空 try 块是"功能被删、挂载点留下"的典型残留（边缘折射删掉后就来过一个）。
const emptyTry = shipped.match(/try\s*\{\s*\}\s*catch/g);
if (emptyTry) warn('交付件里有空 try 块', `${emptyTry.length} 处 —— 通常是被删功能留下的空壳`);
else pass('交付件里没有空 try 块');

/* ------------------------------------------------------------------ */
/* 7. src/ 与交付件同步（已拆包时）                                     */
/* ------------------------------------------------------------------ */if (fs.existsSync(path.join(ROOT, 'src', 'host.template.user.js'))) {
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'tools', 'bundle.mjs'), '--check'], { stdio: 'pipe' });
    pass('src/ 重建结果与交付件逐字节一致');
  } catch (e) {
    bad('src/ 与交付件不一致', '改完 src/ 要跑 node tools/bundle.mjs --in-place');
  }
}

/* ------------------------------------------------------------------ */
/* 8. 文档 ↔ 实现漂移                                                  */
/* ------------------------------------------------------------------ */
const readmePath = path.join(ROOT, 'README.md');
if (fs.existsSync(readmePath)) {
  const readme = readUtf8(readmePath);
  // README 里点名提到的标识符，如果代码里一个都找不到，说明文档在描述已删除的功能
  const named = [
    { token: 'REFRACT_BUDGET', what: '边缘折射预算常量' },
    { token: 'data-sl-refract', what: '折射诊断属性' },
    { token: 'feDisplacementMap', what: '边缘折射（SDF 位移图）' },
    { token: 'CSS_MAIN', what: '内嵌样式常量' },
    { token: 'CONFIG', what: '脚本行为开关' },
  ];
  const missing = named.filter((n) => readme.includes(n.token) && !shipped.includes(n.token));
  if (missing.length) {
    warn('README 描述了代码里已不存在的功能',
      missing.map((m) => `${m.what}（${m.token}）`).join('、'));
  } else {
    pass('README 提到的标识符都在代码里');
  }

  // README 里写死的体积数字，和实际交付件对不上会误导用户（历史上有 430 / 460 / 675 / 835 四种说法）
  const actualKb = kb(shipped);
  const claimed = [...readme.matchAll(/(?:约\s*)?(\d{3})\s*KB/g)].map((m) => ({
    kb: Number(m[1]),
    line: readme.slice(0, m.index).split('\n').length,
  }));
  if (!claimed.length) {
    info('README 未写死体积数字', '不会随打包漂移');
  } else {
    const off = claimed.filter((c) => Math.abs(c.kb - actualKb) / actualKb > 0.1);
    if (off.length) {
      warn('README 的体积数字与交付件不符',
        `实际 ${actualKb.toFixed(0)} KB；对不上的是 ` +
        off.map((c) => `${c.kb} KB（第 ${c.line} 行）`).join('、'));
    } else {
      pass('README 体积数字与交付件相符', `实际 ${actualKb.toFixed(0)} KB，README 写 ${claimed.map((c) => c.kb).join(' / ')} KB`);
    }
  }
}

/* ------------------------------------------------------------------ */
/* 汇总                                                                */
/* ------------------------------------------------------------------ */
const fails = results.filter((r) => r.level === 'fail');
const warns = results.filter((r) => r.level === 'warn');

for (const r of results) {
  const d = r.detail ? `  \x1b[90m${r.detail}\x1b[0m` : '';
  if (r.level === 'ok') ok(`${r.name}${d}`);
  else if (r.level === 'warn') console.log(`\x1b[33m!\x1b[0m ${r.name}${d}`);
  else if (r.level === 'info') { if (!QUIET) console.log(`\x1b[90m· ${r.name}${d}\x1b[0m`); }
  else console.log(`\x1b[31m✗ ${r.name}${d}\x1b[0m`);
}

console.log('');
if (fails.length) {
  console.log(`\x1b[31m${fails.length} 项失败\x1b[0m，${warns.length} 项提示`);
  process.exit(1);
}
console.log(`\x1b[32m全部通过\x1b[0m，${warns.length} 项提示`);
