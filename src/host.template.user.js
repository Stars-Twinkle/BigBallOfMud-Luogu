// ==UserScript==
// @name       BigBallOfMud Luogu
// @namespace    bigballofmud-luogu
// @version      20261027.149
// @updateURL    https://stars-twinkle.github.io/BigBallOfMud-Luogu/bigballofmud-luogu-switch.user.js
// @downloadURL  https://stars-twinkle.github.io/BigBallOfMud-Luogu/bigballofmud-luogu-switch.user.js
//               ↑ GitHub Pages（项目 Pages，/BigBallOfMud-Luogu/ 子路径，与个人主页不冲突）：
//                 无 CDN 缓存、Content-Type 正确、国内可达。
//                 kkgithub 的证书 2026-08-16 已过期，raw.githubusercontent 国内超时，均不可用。
// @homepageURL  https://github.com/Stars-Twinkle/BigBallOfMud-Luogu
//                ↑ 更新走仓库 raw。篡改猴的"检查更新"默认每 24 小时一次，
//                  发现 @version 变大就自动装上（本项目的 publish.ps1 每次发布自动 +0.01）。
//                  若你的网络访问不了 raw.githubusercontent.com，把上面两行换成 jsDelivr 镜像：
//                  https://cdn.jsdelivr.net/gh/Stars-Twinkle/BigBallOfMud-Luogu@main/bigballofmud-luogu-switch.user.js
// @description  液态玻璃主题（样式已打包在本脚本内，由它注入）。装这一个就够了，不需要 Stylus。功能：① 注入全部外观（约 21 万字符，按域名分主站 / 网校两组）；② 顶栏"私信、通知"右边放一个可点的三态配色开关（跟随系统/深色/浅色，选择被记住）；③ 深色下运行"对比度守卫"，自动修掉洛谷写死的浅字浅底/深字深底。
// @author       StarsTwinkle
// @license      CC BY-NC-SA
// @match        https://www.luogu.com.cn/*
// @match        https://class.luogu.com.cn/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @grant        GM_setClipboard
// @grant        GM_cookie
// @connect      music.163.com
// @connect      music.126.net
// @connect      y.qq.com
// @connect      api.bilibili.com
// @connect      api.deepseek.com
// @connect      raw.githubusercontent.com
// @connect      stars-twinkle.github.io
// @connect      cdn.jsdelivr.net
// @connect      gcore.jsdelivr.net
// @connect      raw.kkgithub.com
// @connect      testingcf.jsdelivr.net
//                ↑ music.126.net 是网易云 CDN：outer/url 会 302 到
//                  m801/m704/m804.music.126.net，篡改猴对**跳转后的域名**也要
//                  在 @connect 里放行，否则 GM_xmlhttpRequest 直接失败（onerror）。
//                  缺这一条时下载音频永远是空，日志里只有 enhance 没有「下载完成」。
//                ↑ 用篡改猴的跨域存储记住「主题中景图」的地址：
//                  首页（旧前端）与网校（另一套前端）自己页面上都没有这个变量，
//                  只能靠在这里存一份、两个域名共享（localStorage 是按域名隔离的，读不到）。
// ==/UserScript==

/* ★ 这个文件是装进 **Tampermonkey（油猴）** 的。
   别和项目里那些 .mjs 搞混 —— 那些是 Node 命令行工具，装不了。
   判断方法：本文件第一行就是 // ==UserScript==，油猴靠它识别。
   安装：油猴图标 → 添加新脚本 → 清空编辑区 → 粘贴本文件全部内容 → Ctrl+S               */

/*
 * 为什么要用 JS（纯 CSS 做不到的两件事）
 *   1) 顶栏按钮：CSS 不能创建元素，伪元素也收不到状态、存不了状态。
 *   2) 对比度守卫：CSS 只能"猜到哪条规则就改哪条"；JS 可以直接量**最终算出来的**颜色，
 *      凡是"字和底都亮 / 都暗"的就地修掉。
 *
 * 与样式表的分工：样式本身**打包在本脚本里**（内嵌的 CSS_MAIN / CSS_SCHOOL 字符串），
 * 由脚本在 document-start 注入 <style>，所以不需要 Stylus。除此之外脚本还做三件事：
 *   · 往 <html> 写 data-sl-theme（样式里三条 color-scheme 规则接管外观）
 *   · 覆盖主站与**网校**（class.luogu.com.cn）：网校是独立域名、独立前端，
 *     同样靠 color-scheme 驱动样式里的 light-dark()，所以模式要写进去。
 *   · 切换按钮两个站点都有，但落点不同：
 *       主站 → 顶栏右侧（私信/通知的右面）
 *       网校 → 有侧边栏时：nav.lfe-body 里"学习"（a[href$="/learn"]）的下面
 *              无侧边栏（主页）时：nav.user-nav 里客服（a[href$="/service"]）的左边
 *   · 对比度守卫仍只跑主站（它按计算值改内联色，网校那套 DOM 未做验证）。
 *   · 切换那一帧往 <html> 加 .sl-theme-switching（样式里定义了一段"统一短过渡"）
 *   · 深色下给个别元素写内联 color（对比度守卫）
 */

(function () {
    'use strict';

    /* ====================== GM 能力桥接（必须放在最前面）======================
       为什么要在顶层做、而不能等到挂播放器时再做：
         · 播放器脚本是用 new Function(PLAYER_JS) 执行的，它脱离篡改猴沙箱的
           作用域链（new Function 的作用域是全局，不是外层闭包），所以在播放器里
           直接引用 GM_xmlhttpRequest 永远拿不到。
         · 但如果用户窗口太窄、或者不在主站，mountPlayer() 会提前 return，
           桥接就白做了 —— 所以放到 IIFE 一开始就做，与挂载逻辑解耦。

       同时把「实际拿到了什么」记下来，供播放器显示诊断：
         window.__bomGM = { xmlhttpRequest, grants, hasGM }
       用户报「歌单解析需要 GM」时，看 grants 就知道篡改猴到底授没授权。 */
    try {
        var __gmReq = null;
        if (typeof GM_xmlhttpRequest === 'function') {
            __gmReq = GM_xmlhttpRequest;
        } else if (typeof GM !== 'undefined' && GM && typeof GM.xmlHttpRequest === 'function') {
            __gmReq = function (opt) {
                try {
                    GM.xmlHttpRequest({ method: opt.method, url: opt.url, timeout: opt.timeout || 12000 })
                        .then(function (res) {
                            if (opt.onload) opt.onload({ responseText: res.responseText, status: res.status });
                        })
                        ['catch'](function () { if (opt.onerror) opt.onerror(); });
                } catch (e) { if (opt.onerror) opt.onerror(); }
            };
        }
        var __grants = '(读不到 GM_info)';
        try {
            if (typeof GM_info !== 'undefined' && GM_info && GM_info.script && GM_info.script.grant) {
                __grants = [].concat(GM_info.script.grant).join(',');
            } else if (typeof GM_info !== 'undefined' && GM_info && GM_info.scriptMetaStr) {
                var gm = String(GM_info.scriptMetaStr).match(/@grant\s+(\S+)/g);
                __grants = gm ? gm.join(',') : '(无 @grant)';
            }
        } catch (e) { /* 忽略 */ }
        /* ★★ 必须写进页面真 window（unsafeWindow）：
           在有 @grant 的情况下，脚本里的 window 是篡改猴沙箱的副本，
           往它上面挂属性，页面上下文（以及我们用 new Function 执行的播放器代码）
           是读不到的 —— 日志里就会看到「GM 桥接: null」，歌单永远解析不了。
           所以 unsafeWindow 优先，再顺手写一份到沙箱 window 兜底。 */
        var __bom = {
            xmlhttpRequest: __gmReq,
            hasGM: !!__gmReq,
            grants: __grants,
            ver: (function () {
                try {
                    if (typeof GM_info !== 'undefined' && GM_info && GM_info.script) {
                        return GM_info.script.version || '';
                    }
                } catch (e) { /* 忽略 */ }
                return '';
            })()
        };
        var __wins = [];
        try { if (typeof unsafeWindow !== 'undefined' && unsafeWindow) __wins.push(unsafeWindow); } catch (e) { /* 忽略 */ }
        try { if (window) __wins.push(window); } catch (e) { /* 忽略 */ }
        try { if (typeof document !== 'undefined' && document.defaultView) __wins.push(document.defaultView); } catch (e) { /* 忽略 */ }
        for (var __wi = 0; __wi < __wins.length; __wi++) {
            try { __wins[__wi].__bomGM = __bom; } catch (e) { /* 忽略 */ }
        }
    } catch (e) {
        try {
            var __fb = { xmlhttpRequest: null, hasGM: false, grants: '(桥接异常)', ver: '' };
            if (typeof unsafeWindow !== 'undefined' && unsafeWindow) unsafeWindow.__bomGM = __fb;
            window.__bomGM = __fb;
        } catch (e2) {}
    }

    /* ====================== 可调配置 ====================== */
    var CONFIG = {
        showToggle: true,          // 是否在顶栏放配色开关
        contrastGuard: true,       // 是否启用深色下的对比度守卫
        guardSkipInlineColor: true, // 跳过"洛谷自己写了内联 color"的元素
        // 跳过"彩色徽章 / 标签"整棵子树：它们的底色是语义色（黄=IOI、红=官方比赛…），
        // 前景由洛谷按底色配好（白字或深字）。守卫按"对比度"去量这些彩底毫无意义，
        // 只会把白字改成深字（用户："这东西是黑的显然不对"）。
        //   旧首页：.am-badge + .lg-bg-*      新前端：[class*="lcolor-bg-"]
        guardSkipColorChip: true,
        // ⚠️ 这两个值是**一对跷跷板**，调过头就出事（两个方向的用户反馈都来过）：
        //   · 4.5 / 不设 target：偏灰的次要文字会被放过 → "这些文字不应该是白的吗"
        //   · 6.0 / 7.5        ：连次要文字一起拉到接近纯白，**层次全没了** → "所有正文都写成白色"
        //   结论：**层次由样式负责**（--lg-text 给正文、--lg-text-weak 给次要），
        //   守卫只修"真的读不清"的，所以门槛回到 WCAG AA，修正目标也克制一点。
        guardMinRatio: 4.5,        // WCAG AA 正文标准：低于它才动手
        guardTargetRatio: 6.0,     // 修正到"清楚可读"即可，不追求纯白
        guardMaxNodes: 4000,       // 单次扫描上限（防御性：页面异常大时别卡）
        mutationDelay: 600,        // 页面变化后重跑守卫的防抖（私信这类页面变化频繁）
        switchFallbackMs: 150,     // 读不到 CSS 变量时，切换过渡的兜底时长
        // 顶栏的「齿轮」入口（插件设置面板）。★ 与 showToggle 独立：
        // 关掉配色按钮不该连带把设置面板也锁死（否则用户再也打不开设置）。
        showSettings: true,
        debug: false
    };

    var MODE_KEY = 'sl-theme-mode';

    /* localStorage 的安全读写：隐私模式下可能抛异常，读失败给默认值、写失败静默。 */
    function lsGet(key, dflt) {
        try {
            var v = localStorage.getItem(key);
            return v === null ? dflt : v;
        } catch (e) { return dflt; }
    }
    function lsSet(key, val) {
        try { localStorage.setItem(key, val); } catch (e) { /* 忽略 */ }
    }
    /* native = 完全跟随洛谷自己的深色模式（脚本不碰任何颜色，只保留玻璃外观）。
       其余三种模式都会把洛谷**锁在亮色**（html[data-sl-lock="light"]），
       否则洛谷的原生深色会和脚本的深色叠在一起打架。 */
    var MODES = ['native', 'auto', 'dark', 'light'];
    var LABELS = { native: '配色：跟随洛谷', auto: '配色：跟随系统', dark: '配色：深色', light: '配色：浅色' };
    var ICONS = {
        native: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">' +
                '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/>' +
                '<circle cx="12" cy="12" r="3.6" fill="currentColor"/></svg>',
        auto: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">' +
              '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/>' +
              '<path d="M12 3.5a8.5 8.5 0 0 0 0 17z" fill="currentColor"/></svg>',
        dark: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">' +
              '<path d="M20 14.6A8.6 8.6 0 0 1 9.4 4 7.2 7.2 0 1 0 20 14.6z" fill="none" ' +
              'stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
        light: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">' +
               '<circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="1.8"/>' +
               '<g stroke="currentColor" stroke-width="1.8" stroke-linecap="round">' +
               '<path d="M12 2.4v2.6M12 19v2.6M2.4 12h2.6M19 12h2.6M5.2 5.2l1.9 1.9M16.9 16.9l1.9 1.9' +
               'M18.8 5.2l-1.9 1.9M7.1 16.9l-1.9 1.9"/></g></svg>'
    };

    var root = document.documentElement;
    var isMain = location.hostname === 'www.luogu.com.cn';
    // 网校（class.luogu.com.cn）是独立域名、独立前端：那里没有主站顶栏，
    // 但**也需要切换按钮**（用户："切换按钮消失，需要重写，到侧边栏学习图标的下面"）。
    var isSchool = location.hostname === 'class.luogu.com.cn';

    /* ======================================================================
       一、配色模式
       ====================================================================== */
    function getMode() {
        var v = lsGet(MODE_KEY, '');
        return MODES.indexOf(v) >= 0 ? v : 'auto';
    }

    function applyMode(mode) {
        // ★ root 是 document-start 那一刻取的，那时 <html> 可能还没建好（null）。
        //   一旦是 null，这里以前直接 return —— 结果"这一页永远没有 data-sl-theme"，
        //   页面按**系统**配色渲染，而切换按钮显示的却是**用户选的**模式，
        //   于是出现"按钮状态一样、两页明暗却相反"（用户："模式是一样的"但渲染不同）。
        //   现在每次调用都补取一次，取到就落属性。
        if (!root) root = document.documentElement;
        if (!root) return;
        if (mode === 'native') {
            /* 交回洛谷：不写 data-sl-theme、不留锁，组件的颜色由洛谷自己管。
               但**玻璃**（light-dark() 那套）必须知道当前明暗，否则会出现
               「洛谷浅色、玻璃还是深色」。所以这里探测洛谷的实际状态：
                 ① 洛谷若自己写了 color-scheme（单值），沿用；
                 ② 否则看 window._feInjection 里的用户设置；
                 ③ 都没有就交给系统（prefers-color-scheme）。
               写回去的 color-scheme 只用于给 light-dark() 选值。 */
            root.removeAttribute('data-sl-theme');
            root.removeAttribute('data-sl-lock');
            var lv = '';
            try {
                var csNow = getComputedStyle(root).colorScheme || '';
                if (csNow === 'dark' || csNow === 'light') lv = csNow;
            } catch (e) { /* 忽略 */ }
            if (!lv) {
                try {
                    var inj = window._feInjection;
                    var set = inj && (inj.userSetting || inj.user);
                    var t = set && (set.theme || set.colorScheme || set.colorMode || set.darkMode);
                    if (typeof t === 'boolean') lv = t ? 'dark' : 'light';
                    else if (typeof t === 'string') {
                        var tl = t.toLowerCase();
                        if (tl === 'dark' || tl === 'light') lv = tl;
                    }
                } catch (e2) { /* 忽略 */ }
            }
            try {
                if (lv) root.style.setProperty('color-scheme', lv);
                else root.style.removeProperty('color-scheme');
            } catch (e3) { /* 忽略 */ }
            return;
        }
        /* 其余模式：脚本自己接管明暗。
           ★ 不再用 data-sl-lock / 内联 color-scheme 去"锁亮"——
             light-dark() 是按 color-scheme 取值的，锁成 light 反而让深色模式拿到浅色，
             表现就是"切换后很奇怪，刷新才好"。洛谷的原生深色改用 CSS 覆盖处理。 */
        root.removeAttribute('data-sl-lock');
        if (mode === 'auto') root.removeAttribute('data-sl-theme');
        else root.setAttribute('data-sl-theme', mode);
        /* ★ 双保险：**直接写内联 color-scheme**。
           样式里那两条 :root[data-sl-theme] 规则负责主题三态，但一旦它们因为任何原因失效
           （历史上真的发生过：规则被嵌进 :root { } 里，解析成后代选择器后永不匹配），
           内联值仍然能驱动 light-dark()，不至于"点了没反应"。 */
        try {
            if (mode === 'auto') root.style.removeProperty('color-scheme');
            else root.style.setProperty('color-scheme', mode);
        } catch (e) { /* 忽略：个别环境不允许写内联也就算了 */ }
    }

    function saveMode(mode) {
        lsSet(MODE_KEY, mode);
    }

    function isDarkNow() {
        if (!root) root = document.documentElement;
        var m = root && root.getAttribute('data-sl-theme');
        if (m === 'dark') return true;
        if (m === 'light') return false;
        /* native（没有 data-sl-theme）：读洛谷实际生效的 color-scheme，
           它变了说明用户切了洛谷的深色，玻璃外观要跟着走。 */
        try {
            var cs = (root.style && root.style.colorScheme) || getComputedStyle(root).colorScheme || '';
            if (cs.indexOf('dark') >= 0 && cs.indexOf('light') < 0) return true;
            if (cs.indexOf('light') >= 0 && cs.indexOf('dark') < 0) return false;
        } catch (e) { /* 忽略 */ }
        try { return window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) { return false; }
    }

    // 切换过渡时长：优先读样式里的 --sl-switch-duration，读不到用兜底值。
    // 这样"时长"只写在样式里一处，脚本跟着走，不会两边不一致。
    function switchDurationMs() {
        try {
            if (!root) root = document.documentElement;
            if (!root) return CONFIG.switchFallbackMs;
            var v = (getComputedStyle(root).getPropertyValue('--sl-switch-duration') || '').trim();
            var n = parseFloat(v);
            if (!isNaN(n)) return v.indexOf('ms') >= 0 ? n : n * 1000;   // 支持 140ms / .14s
        } catch (e) { /* 忽略 */ }
        return CONFIG.switchFallbackMs;
    }

    /* ======================================================================
       二、顶栏开关按钮（放在"私信、通知"的右边）
       从 bundle 里读到的顶栏右侧顺序：
         .nav-search（搜索）→ a[href=/chat]（私信）→ a[href=/notification]（通知）
         → 设置下拉 → .avatar（头像）
       所以"私信和通知的右面"= 通知链接的下一个位置。
       ====================================================================== */
    function paint(btn, mode) {
        btn.innerHTML = ICONS[mode];
        btn.title = LABELS[mode] + '（点击切换）';
        btn.setAttribute('aria-label', LABELS[mode]);
        btn.setAttribute('data-mode', mode);
    }

    function findSpot(bar, btn) {
        var links = bar.querySelectorAll('a[href]');
        var hit = null, i;
        for (i = 0; i < links.length; i++) {
            if (links[i] === btn || links[i].hasAttribute('data-sl-theme-toggle')) continue;
            var h = links[i].getAttribute('href') || '';
            if (/(^|\/)(chat|notification)(\/|$|\?|#)/.test(h)) hit = links[i];
        }
        if (hit && hit.parentElement) return { parent: hit.parentElement, before: hit.nextSibling };

        // 退路 1：FontAwesome 渲染后的图标类名
        var icon = bar.querySelector('.fa-bell, .fa-envelope');
        if (icon) {
            var host = icon.closest('a, button') || icon;
            if (host && host.parentElement) return { parent: host.parentElement, before: host.nextSibling };
        }
        // 退路 2：插到头像左边
        var av = bar.querySelector('.avatar');
        if (av) {
            var box = av.closest('span') || av;
            if (box && box.parentElement) return { parent: box.parentElement, before: box };
        }
        // 退路 3：右侧容器末尾
        var right = bar.querySelector('.right') || bar;
        return { parent: right, before: null };
    }

    /* 网校有**两种布局**，落点分别按用户 DevTools 实证：
       ── 布局 A：带侧边栏（学习中心 /learn、播放页 /classroom）
          <nav class="lfe-body" style="background-color: rgb(52,73,94); color: rgb(221,221,221);">
            <a href="/"       class="route-link-active color-none">
            <a href="/course" class="color-none">
            <a href="/learn"  class="color-none">        ← 学习
          要求：放在"学习"图标的**下面**。
       ── 布局 B：主页（无侧边栏）
          <div class="header-layout tiny"><div class="container">
            <nav class="user-nav">
              <a href="/service">    <svg class="svg-inline--fa fa-headset">   ← 客服（耳机）
              <a href="/order/cart"> …
              …头像…
          要求：放在**客服图标的左边**（用户："主页没有侧边栏，放在客服图标的左边"）。
       返回 layout 字段，供调用处决定竖排/横排样式。 */
    function findSpotSchool() {
        // 布局 A：侧边栏
        var nav = document.querySelector('nav.lfe-body');
        if (nav) {
            var learn = nav.querySelector('a[href$="/learn"]');
            if (learn && learn.parentElement) return { parent: learn.parentElement, before: learn.nextSibling, layout: 'side' };
            var links = nav.querySelectorAll('a[href]');
            if (links.length) {
                var last = links[links.length - 1];
                return { parent: last.parentElement, before: last.nextSibling, layout: 'side' };
            }
            return { parent: nav, before: null, layout: 'side' };
        }
        // 布局 B：顶栏 user-nav（主页）—— 插到客服（/service）左边
        var userNav = document.querySelector('nav.user-nav');
        if (userNav) {
            var svc = userNav.querySelector('a[href$="/service"]');
            if (svc && svc.parentElement) return { parent: svc.parentElement, before: svc, layout: 'top' };
            return { parent: userNav, before: userNav.firstChild, layout: 'top' };
        }
        return null;
    }

    function makeButton() {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sl-theme-toggle';
        btn.setAttribute('data-sl-theme-toggle', '1');
        // 内联样式：脚本要能独立工作（样式表里没有这个类的规则）
        btn.style.cssText = [
            'display:inline-flex', 'align-items:center', 'justify-content:center',
            'flex:0 0 auto', 'align-self:center', 'width:2rem', 'height:2rem',
            'margin:0 .3rem', 'padding:0', 'background:transparent',
            'border:1px solid currentColor', 'border-radius:99px', 'color:inherit',
            'cursor:pointer', 'opacity:.75', 'transition:opacity .2s ease'
        ].join(';');

        btn.addEventListener('mouseenter', function () { btn.style.opacity = '1'; });
        btn.addEventListener('mouseleave', function () { btn.style.opacity = '.75'; });
        btn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();                       // 顶栏有"点外部关闭下拉"之类的监听器
            var next = MODES[(MODES.indexOf(getMode()) + 1) % MODES.length];
            saveMode(next);
            switchMode(function () { applyMode(next); paint(btn, next); });
        });

        paint(btn, getMode());
        return btn;
    }

    function ensureButton() {
        if (!CONFIG.showToggle) return;

        // —— 网校：侧边栏（学习下面）或顶栏（客服左边），两套布局都覆盖 ——
        if (isSchool) {
            var sp = findSpotSchool();
            if (!sp) return;                                   // 两套宿主都没出现，下一轮再试
            var host = sp.parent;
            var sb = host.querySelector('[data-sl-theme-toggle]') ||
                     document.querySelector('[data-sl-theme-toggle]');
            if (!sb) { sb = makeButton(); sb.className = 'sl-theme-toggle sl-theme-toggle-school'; }
            if (sp.layout === 'side') {
                // 竖排图标列：块级 + 居中
                sb.style.display = 'flex';
                sb.style.margin = '.5rem auto';
                sb.style.width = '2.2rem';
                sb.style.height = '2.2rem';
            } else {
                // 顶栏横排：跟旁边的图标按钮同一尺寸与间距
                sb.style.display = 'inline-flex';
                sb.style.margin = '0 .35rem';
                sb.style.width = '2rem';
                sb.style.height = '2rem';
            }
            if (sb.parentElement !== sp.parent || sb.nextSibling !== sp.before) {
                sp.parent.insertBefore(sb, sp.before);
            }
            if (sb.getAttribute('data-mode') !== getMode()) paint(sb, getMode());
            return;
        }

        if (!isMain) return;
        var bar = document.querySelector('.top-bar');
        if (!bar) return;

        var btn = bar.querySelector('[data-sl-theme-toggle]');
        if (!btn) btn = makeButton();

        // 位置纠偏：首屏渲染竞态时按钮可能先挂到了 .top-bar 上，Vue 重建也可能挪走它。
        // 原来只检查"在不在顶栏里"、从不核对位置 → 它就一直飘在栏外。现在每次核对并搬回去。
        var spot = findSpot(bar, btn);
        if (btn.parentElement !== spot.parent || btn.nextSibling !== spot.before) {
            spot.parent.insertBefore(btn, spot.before);
        }
        if (btn.getAttribute('data-mode') !== getMode()) paint(btn, getMode());
    }

    /* ======================================================================
       二·六、插件设置面板（替代洛谷自带的「外观」按钮）
       ----------------------------------------------------------------------
       洛谷登录后在顶栏有一排图标，其中「画笔 / pen-swirl」那个点开是
       「强制收缩左侧导航栏」「启用毛玻璃效果」—— 这两项在这里都没意义了
       （导航宽度与毛玻璃都由本样式接管），所以把它隐藏，原位换成齿轮：
       点开是插件自己的设置面板：配色三态、自动续播、音乐库、关于。
       面板用 position:fixed 贴着按钮算位置，避免顶栏里没有定位祖先的问题。
       ====================================================================== */
    var GEAR_ICON =
        '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="3.1" fill="none" stroke="currentColor" stroke-width="1.7"/>' +
        '<path d="M19.4 13.6a7.7 7.7 0 0 0 0-3.2l1.9-1.5-1.9-3.3-2.3.9a7.7 7.7 0 0 0-2.7-1.6L14 2.4h-4l-.4 2.5a7.7 7.7 0 0 0-2.7 1.6l-2.3-.9-1.9 3.3 1.9 1.5a7.7 7.7 0 0 0 0 3.2l-1.9 1.5 1.9 3.3 2.3-.9a7.7 7.7 0 0 0 2.7 1.6l.4 2.5h4l.4-2.5a7.7 7.7 0 0 0 2.7-1.6l2.3.9 1.9-3.3z" ' +
        'fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';

    var settingsPanel = null;
    var settingsBtn = null;

    /* 把洛谷那个「外观」按钮藏掉：它的两项（收缩导航 / 毛玻璃）都已被样式接管。
       ★ 只认「不在我们自己按钮内部」的 pen-swirl，避免误伤。 */
    function hideLegacyAppearance() {
        if (!isMain) return;
        /* ★ 条件化（用户要求「别硬改」）：
           · 非「跟随洛谷」模式：洛谷那支画笔的两项（收缩导航 / 毛玻璃）都被本样式接管了，
             继续藏起来，避免和插件设置重复；
           · 「跟随洛谷」模式：颜色全交回洛谷了，**必须**把画笔放出来，
             否则用户没法在洛谷那边切深色。 */
        var native = getMode() === 'native';
        var svgs = document.querySelectorAll('svg.fa-pen-swirl, svg[data-icon="pen-swirl"]');
        for (var i = 0; i < svgs.length; i++) {
            var s = svgs[i];
            if (s.closest('[data-sl-theme-toggle]') || s.closest('[data-sl-settings]')) continue;
            var host = s.closest('button') || s.closest('a') || s.parentElement;
            if (!host || !host.style) continue;
            if (native) {
                /* 只撤销**我们自己**藏的那一次（带标记），不碰洛谷自己的显示逻辑 */
                if (host.getAttribute('data-sl-hid') === '1') {
                    host.style.display = '';
                    host.removeAttribute('data-sl-hid');
                }
            } else if (host.style.display !== 'none') {
                host.style.display = 'none';
                host.setAttribute('data-sl-hid', '1');
            }
        }
    }

    function paintSettingsPanel() {
        if (!settingsPanel) return;
        var mode = getMode();
        var segs = settingsPanel.querySelectorAll('[data-sl-set-mode]');
        for (var i = 0; i < segs.length; i++) {
            var on = segs[i].getAttribute('data-sl-set-mode') === mode;
            segs[i].style.background = on
                ? 'linear-gradient(180deg,rgba(255,255,255,.92),rgba(255,255,255,.72))'
                : 'transparent';
            segs[i].style.color = on ? '#1f2329' : 'var(--lg-text-weak)';
            segs[i].style.boxShadow = on ? '0 1px 3px rgba(0,0,0,.16),inset 0 1px 0 #fff' : 'none';
        }
    }

    function setModeFromPanel(mode) {
        saveMode(mode);
        switchMode(function () { applyMode(mode); });
        var toggle = document.querySelector('[data-sl-theme-toggle]');
        if (toggle) paint(toggle, mode);
        paintSettingsPanel();
    }

    /* ── 设置面板控件（对照 Kyant0/AndroidLiquidGlass 的 LiquidToggle）──────
       轨道 64×28dp、滑块 40×24dp **胶囊**（不是圆形），静止时纯白不透明，
       按下才变成透明玻璃（blur + saturate），对应 onDrawSurface 里 alpha = 1 - pressProgress。
       这里按 0.8 缩放到面板尺寸（轨道 52×24、滑块 32×20、行程 18px），
       用 CSS 的 :active / backdrop-filter 近似那条"白 → 玻璃"的过渡
       （CSS 拿不到 pressProgress，只能整段切换）。 */
    function makeLiquidKnob(w, h) {
        var k = document.createElement('span');
        k.style.cssText = [
            'position:absolute', 'left:0', 'top:2px', 'width:' + w + 'px', 'height:' + h + 'px',
            'border-radius:' + Math.round(h / 2) + 'px',
            'background:linear-gradient(180deg,#fff,#f0f1f3)',
            'box-shadow:0 2px 5px rgba(0,0,0,.26),inset 0 1px 0 #fff,inset 0 -1px 1px rgba(0,0,0,.05)',
            'transition:transform .22s cubic-bezier(.4,0,.2,1),background .16s ease,box-shadow .16s ease',
            'pointer-events:none', 'will-change:transform'
        ].join(';');
        return k;
    }

    function makeLiquidToggle(on, onChange) {
        var wrap = document.createElement('button');
        wrap.type = 'button';
        wrap.setAttribute('role', 'switch');
        /* 轨道 64×28 → 52×24 */
        wrap.style.cssText = [
            'position:relative', 'flex:0 0 auto', 'width:52px', 'height:24px',
            'padding:0', 'border:0', 'border-radius:12px', 'cursor:pointer',
            'transition:background .24s cubic-bezier(.4,0,.2,1)',
            'box-shadow:inset 0 1px 3px rgba(0,0,0,.16)'
        ].join(';');
        var gloss = document.createElement('span');
        gloss.style.cssText = 'position:absolute;inset:0;border-radius:inherit;pointer-events:none;' +
            'background:linear-gradient(180deg,rgba(255,255,255,.42),rgba(255,255,255,0) 58%);z-index:2';
        var knob = makeLiquidKnob(32, 20);
        wrap.appendChild(gloss);
        wrap.appendChild(knob);

        function paint(v) {
            wrap.setAttribute('aria-checked', v ? 'true' : 'false');
            wrap.style.background = v
                ? 'linear-gradient(180deg,#4cd964,#34c759)'
                : 'light-dark(rgba(120,120,120,.20),rgba(120,120,136,.36))';
            knob.style.transform = v ? 'translateX(18px)' : 'translateX(2px)';
        }
        paint(!!on);

        /* 按下：白色 → 半透明玻璃（对应 onDrawSurface 的 alpha = 1 - progress） */
        function press(v) {
            if (v) {
                knob.style.background = 'rgba(255,255,255,.28)';
                knob.style.webkitBackdropFilter = 'blur(6px) saturate(160%)';
                knob.style.backdropFilter = 'blur(6px) saturate(160%)';
                knob.style.boxShadow = '0 2px 10px rgba(0,0,0,.22),inset 0 1px 0 rgba(255,255,255,.55)';
            } else {
                knob.style.background = 'linear-gradient(180deg,#fff,#f0f1f3)';
                knob.style.webkitBackdropFilter = '';
                knob.style.backdropFilter = '';
                knob.style.boxShadow = '0 2px 5px rgba(0,0,0,.26),inset 0 1px 0 #fff,inset 0 -1px 1px rgba(0,0,0,.05)';
            }
        }
        wrap.addEventListener('pointerdown', function () { press(true); });
        wrap.addEventListener('pointerup', function () { press(false); });
        wrap.addEventListener('pointerleave', function () { press(false); });
        wrap.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            on = !on;
            paint(on);
            if (onChange) onChange(on);
        });
        return wrap;
    }

    /* 设置面板里的一行：左侧标签 + 右侧控件。 */
    function settingsRow(label, first) {
        var r = document.createElement('div');
        r.style.cssText = 'display:flex;align-items:center;justify-content:space-between;' +
            'gap:12px;margin-top:10px';
        if (first) r.style.marginTop = '0';
        var l = document.createElement('span');
        l.textContent = label;
        l.style.cssText = 'color:var(--lg-text-weak);flex:0 0 auto';
        r.appendChild(l);
        return r;
    }

    /* 设置面板里的按钮（音乐库 / 关于共用一个外观）。 */
    function settingsButton(text) {
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        b.style.cssText = 'border:1px solid var(--lg-border);' +
            'background:light-dark(rgba(255,255,255,.55),rgba(255,255,255,.08));' +
            'color:var(--lg-text);font:inherit;padding:4px 12px;border-radius:8px;cursor:pointer';
        return b;
    }

    /* ① 配色：三态分段控件。 */
    function buildModeRow() {
        var seg = document.createElement('div');
        seg.style.cssText = 'display:flex;gap:2px;padding:2px;border-radius:9px;' +
            'background:light-dark(rgba(15,23,42,.06),rgba(255,255,255,.06))';
        var modes = [['native', '跟随洛谷'], ['auto', '自动'], ['dark', '深色'], ['light', '浅色']];
        modes.forEach(function (m) {
            var b = document.createElement('button');
            b.type = 'button';
            b.textContent = m[1];
            b.setAttribute('data-sl-set-mode', m[0]);
            b.style.cssText = 'border:0;background:transparent;color:var(--lg-text-weak);font:inherit;' +
                'padding:4px 7px;border-radius:7px;cursor:pointer;white-space:nowrap' +
                'transition:background .18s,color .18s,box-shadow .18s';
            b.addEventListener('click', function () { setModeFromPanel(m[0]); });
            seg.appendChild(b);
        });
        var row = settingsRow('配色', true);
        row.appendChild(seg);
        return row;
    }

    /* ③ 自动续播：浏览器拦了自动播放时，等页面上的第一次点击。 */
    function buildAutoResumeRow() {
        var on = lsGet('sl-autoresume', '1') !== '0';
        var row = settingsRow('自动续播');
        row.appendChild(makeLiquidToggle(on, function (v) {
            lsSet('sl-autoresume', v ? '1' : '0');
        }));
        return row;
    }

    /* ②-b AI：DeepSeek 的 Key（只存本地）与模型。 */
    function buildAiKeyRow() {
        var row = settingsRow('AI Key');
        /* 不用 window.prompt：Chrome 在用户点过几次「阻止此页面的更多对话框」之后，
           prompt 会**静默返回 null**，于是永远设不上 Key、按钮也毫无反应。 */
        var input = document.createElement('input');
        input.type = 'password';
        input.placeholder = 'sk-…';
        input.value = lsGet(AI_KEY_STORE, '');
        input.style.cssText = 'width:118px;padding:4px 8px;border-radius:8px;' +
            'border:1px solid var(--lg-border);background:light-dark(rgba(255,255,255,.7),rgba(255,255,255,.08));' +
            'color:var(--lg-text);font:inherit;outline:none';
        input.addEventListener('change', function () {
            var v = (input.value || '').trim();
            if (v) {
                lsSet(AI_KEY_STORE, v);
            } else {
                try { localStorage.removeItem(AI_KEY_STORE); } catch (e) { /* 忽略 */ }
            }
        });
        input.addEventListener('click', function (e) { e.stopPropagation(); });
        row.appendChild(input);
        return row;
    }

    function buildAiModelRow() {
        var models = ['deepseek-flash', 'deepseek-v4-pro'];
        var row = settingsRow('AI 模型');
        var btn = settingsButton(aiModel());
        btn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            var i = models.indexOf(aiModel());
            var next = models[(i + 1) % models.length];
            lsSet(AI_MODEL_STORE, next);
            btn.textContent = next;
        });
        row.appendChild(btn);
        return row;
    }

    /* ②-c 网易云：扫码登录（只保存 MUSIC_U，用于下载时带上）。 */
    function buildNcmRow() {
        var row = settingsRow('网易云登录');
        var logged = !!ncmCookie();
        var btn = settingsButton(logged ? '查看账号' : '扫码');
        btn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            if (ncmCookie()) ncmShowAccount();
            else ncmStartLogin();
        });
        row.appendChild(btn);
        return row;
    }


    /* 检查更新：从 GitHub 拉最新脚本，比对 @version。
       只做「发现新版本 + 给个链接」，不自动安装。 */
    /* raw.githubusercontent.com 在国内经常不通，优先走 jsDelivr 的 GitHub 镜像。 */
    /* 实测（本机）：testingcf 1.7s / kkgithub 0.7s / gcore 2.4s / fastly 5.8s，
       cdn.jsdelivr 与 raw.githubusercontent 都会超时。按速度排。 */
    var UPDATE_URLS = [
        'https://stars-twinkle.github.io/BigBallOfMud-Luogu/bigballofmud-luogu-switch.user.js',
        'https://testingcf.jsdelivr.net/gh/Stars-Twinkle/BigBallOfMud-Luogu@main/bigballofmud-luogu-switch.user.js',
        'https://gcore.jsdelivr.net/gh/Stars-Twinkle/BigBallOfMud-Luogu@main/bigballofmud-luogu-switch.user.js',
        'https://raw.githubusercontent.com/Stars-Twinkle/BigBallOfMud-Luogu/main/bigballofmud-luogu-switch.user.js'
    ];
    var CURRENT_VERSION = (function () {
        try { return GM_info && GM_info.script && GM_info.script.version || ''; } catch (e) { return ''; }
    })();

    function cmpVersion(a, b) {
        var pa = String(a).split('.'), pb = String(b).split('.');
        for (var i = 0; i < Math.max(pa.length, pb.length); i++) {
            var x = parseInt(pa[i] || '0', 10) || 0;
            var y = parseInt(pb[i] || '0', 10) || 0;
            if (x !== y) return x > y ? 1 : -1;
        }
        return 0;
    }

    function checkUpdate(btn) {
        var old = btn.textContent;
        btn.disabled = true;
        btn.textContent = '检查中…';
        var done = function (msg, isNew, ver) {
            btn.disabled = false;
            btn.textContent = isNew ? ('发现 ' + ver) : old;
            btn.title = msg;
            if (isNew) {
                /* 直接开安装链接：TM 会弹安装/更新页，不用再手动找 GitHub。 */
                btn.onclick = function (e) {
                    e.preventDefault();
                    window.open('https://stars-twinkle.github.io/BigBallOfMud-Luogu/bigballofmud-luogu-switch.user.js', '_blank');
                };
            } else {
                setTimeout(function () { btn.textContent = old; }, 3000);
            }
            try { console.log('[bom] 检查更新：' + msg); } catch (e) { /* 忽略 */ }
        };
        /* ★ 用 GM_xmlhttpRequest 而不是 fetch：
           raw.githubusercontent.com 网络是通的，但它不带 CORS 头，
           从 luogu.com.cn 发起的 fetch 会被浏览器拦掉（表现为「拉取失败」）。 */
        var tryIdx = 0;
        function tryNext() {
            return new Promise(function (resolve, reject) {
                if (tryIdx >= UPDATE_URLS.length) { reject(new Error('所有更新源都不可用')); return; }
                var u = UPDATE_URLS[tryIdx++];
                try {
                    GM_xmlhttpRequest({
                        method: 'GET',
                        url: u,
                        timeout: 15000,
                        onload: function (res) {
                            if (res.status !== 200) { tryNext().then(resolve, reject); return; }
                            resolve(res.responseText || '');
                        },
                        onerror: function () { tryNext().then(resolve, reject); },
                        ontimeout: function () { tryNext().then(resolve, reject); }
                    });
                } catch (e) { tryNext().then(resolve, reject); }
            });
        }
        tryNext().then(function (txt) {
            var m = /\/\/\s*@version\s+(\S+)/.exec(txt || '');
            if (!m) { done('远端脚本没有版本号', false, ''); return; }
            var latest = m[1];
            var cur = CURRENT_VERSION || '0';
            if (cmpVersion(latest, cur) > 0) done('有新版本 ' + latest + '（当前 ' + cur + '）', true, latest);
            else done('已是最新版本 ' + cur, false, '');
        }).catch(function (e) {
            done('检查失败：' + (e && e.message), false, '');
        });
    }

    /* ②-d 检查更新。 */
    function buildUpdateRow() {
        var row = settingsRow('检查更新');
        var btn = settingsButton('检查');
        btn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            checkUpdate(btn);
        });
        row.appendChild(btn);
        return row;
    }

    /* ③ 音乐库：打开播放器的库面板（跨上下文读 unsafeWindow）。 */
    function buildLibraryRow() {
        var row = settingsRow('音乐库');
        var btn = settingsButton('打开');
        btn.addEventListener('click', function () {
            /* 播放器用 new Function 在页面上下文跑，__bomPlayer 挂在页面 window 上；
               本脚本有 @grant，window 是沙箱副本 ⇒ 必须读 unsafeWindow。 */
            var player = null;
            try {
                if (typeof unsafeWindow !== 'undefined' && unsafeWindow) player = unsafeWindow.__bomPlayer || null;
            } catch (e) { /* 忽略 */ }
            if (!player) { try { player = window.__bomPlayer || null; } catch (e) { /* 忽略 */ } }
            if (player && typeof player.openLib === 'function') {
                closeSettingsPanel();
                player.openLib();
                return;
            }
            btn.textContent = '播放器未加载';
            setTimeout(function () { btn.textContent = '打开'; }, 1500);
        });
        row.appendChild(btn);
        return row;
    }

    /* ④ 关于：作者与版本，展开后把面板重新贴回按钮下方。 */
    function buildAboutRow(panel) {
        var row = settingsRow('关于');
        var btn = settingsButton('查看');
        row.appendChild(btn);

        var box = document.createElement('div');
        box.style.cssText = 'display:none;margin-top:8px;padding:8px 10px;border-radius:10px;' +
            'background:light-dark(rgba(15,23,42,.05),rgba(255,255,255,.06));' +
            'font-size:12px;line-height:1.7;color:var(--lg-text-weak)';
        var ver = '';
        try {
            if (typeof GM_info !== 'undefined' && GM_info && GM_info.script) {
                ver = GM_info.script.version || '';
            }
        } catch (e) { /* 忽略 */ }
        /* 兜底：启动时已把版本写进 __bomGM.ver（GM_info 读不到的极端情况） */
        if (!ver) {
            try { if (window.__bomGM && window.__bomGM.ver) ver = window.__bomGM.ver; } catch (e) { /* 忽略 */ }
        }
        box.innerHTML = '<b style="color:var(--lg-text)">BigBallOfMud Luogu</b><br>' +
            '作者：StarsTwinkle<br>版本：' + (ver || '未知');

        btn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            var show = box.style.display === 'none';
            box.style.display = show ? 'block' : 'none';
            btn.textContent = show ? '收起' : '查看';
            if (!settingsBtn) return;
            var r = settingsBtn.getBoundingClientRect();
            var top = Math.round(r.bottom + 8);
            if (top + panel.offsetHeight > window.innerHeight - 8) {
                top = Math.max(8, window.innerHeight - panel.offsetHeight - 8);
            }
            panel.style.top = top + 'px';
        });

        return { row: row, box: box };
    }

    /* 点面板外面 / 按 Esc 收起。 */
    function bindPanelDismiss() {
        document.addEventListener('pointerdown', function (e) {
            if (!settingsPanel || settingsPanel.style.display === 'none') return;
            if (settingsPanel.contains(e.target)) return;
            if (settingsBtn && settingsBtn.contains(e.target)) return;
            closeSettingsPanel();
        }, true);
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') closeSettingsPanel();
        });
    }

    function buildSettingsPanel() {
        if (settingsPanel) return settingsPanel;
        var p = document.createElement('div');
        p.setAttribute('data-sl-settings-panel', '1');
        p.style.cssText = [
            'position:fixed', 'z-index:2147483000', 'display:none',
            'width:302px', 'padding:12px 14px', 'border-radius:16px',
            'background:light-dark(rgba(248,250,253,.86),rgba(20,24,30,.86))',
            '-webkit-backdrop-filter:blur(18px) saturate(140%)',
            'backdrop-filter:blur(18px) saturate(140%)',
            'border:1px solid var(--lg-border)',
            'box-shadow:0 18px 48px rgba(10,16,30,.28),inset 0 1px 0 rgba(255,255,255,.28)',
            'color:var(--lg-text)', 'font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
            'user-select:none'
        ].join(';');

        p.appendChild(buildModeRow());
        p.appendChild(buildAutoResumeRow());
        p.appendChild(buildAiKeyRow());
        p.appendChild(buildAiModelRow());
        p.appendChild(buildUpdateRow());
        p.appendChild(buildLibraryRow());
        var about = buildAboutRow(p);
        p.appendChild(about.row);
        p.appendChild(about.box);
        bindPanelDismiss();
        (document.body || document.documentElement).appendChild(p);
        settingsPanel = p;
        return p;
    }

    function closeSettingsPanel() {
        if (settingsPanel) settingsPanel.style.display = 'none';
    }

    function toggleSettingsPanel(anchor) {
        slLog('ui', '设置：toggle 进入');
        try {
            var p = buildSettingsPanel();
            if (!p) { console.error('[bom] 设置面板构建返回空'); return; }
            if (p.style.display !== 'none') { p.style.display = 'none'; return; }
            paintSettingsPanel();
            p.style.display = 'block';
            var r = anchor.getBoundingClientRect();
            p.style.top = Math.round(r.bottom + 8) + 'px';
            var left = Math.round(r.right - p.offsetWidth);
            if (left < 8) left = 8;
            p.style.left = left + 'px';
        } catch (err) {
            /* ★ 以前这里是裸的，任何一行报错都会让按钮「点了没反应」且控制台静默。
               现在显式打出来，方便定位。 */
            console.error('[bom] 打开设置面板失败：', err && (err.stack || err.message || err));
            try { window.__slSettingsError = String(err && (err.stack || err.message || err)); } catch (e2) { /* 忽略 */ }
        }
    }

    function ensureSettingsButton() {
        if (!isMain || !CONFIG.showSettings) return;
        hideLegacyAppearance();
        var bar = document.querySelector('.top-bar');
        if (!bar) return;
        var toggle = bar.querySelector('[data-sl-theme-toggle]');
        if (!toggle) return;                       // 配色按钮还没落位，下一轮再插

        if (!settingsBtn) {
            settingsBtn = document.createElement('button');
            settingsBtn.type = 'button';
            settingsBtn.className = 'sl-theme-toggle sl-settings-toggle';
            settingsBtn.setAttribute('data-sl-settings', '1');
            settingsBtn.innerHTML = GEAR_ICON;
            settingsBtn.title = '插件设置';
            settingsBtn.setAttribute('aria-label', '插件设置');
            settingsBtn.style.cssText = toggle.style.cssText;   // 和配色按钮同一套内联样式
            /* ★ 不在这里绑 click：洛谷会重建顶栏，节点被替换后旧监听就丢了
               （用户实测「点齿轮没反应」）。改用 document 级委托，见 bindSettingsDelegate()。 */
        }
        if (settingsBtn.parentElement !== toggle.parentElement || settingsBtn.previousSibling !== toggle) {
            toggle.parentElement.insertBefore(settingsBtn, toggle.nextSibling);
        }
    }

    /* 设置面板入口：document 级委托。
       为什么不用按钮自己的 addEventListener：
       洛谷会重建顶栏节点，替换后旧监听挂在被丢弃的节点上 —— 表现就是
       「齿轮还在、点它没反应」，手动 .click() 也没有。 */
    var settingsDelegateBound = false;
    function bindSettingsDelegate() {
        if (settingsDelegateBound) return;
        settingsDelegateBound = true;
        document.addEventListener('click', function (e) {
            var t = e.target;
            if (!t || !t.closest) return;
            var btn = t.closest('[data-sl-settings]');
            if (!btn) return;
            slLog('ui', '设置：齿轮点击已捕获');
            e.preventDefault();
            e.stopPropagation();
            try {
                toggleSettingsPanel(btn);
                var p = document.querySelector('[data-sl-settings-panel]');
                slLog('ui', '设置：面板状态', {
                    display: p ? p.style.display : '未创建',
                    w: p ? p.offsetWidth : 0, h: p ? p.offsetHeight : 0
                });
            } catch (err) {
                slLog('error', '设置：toggle 抛错', { err: String(err && (err.message || err)) });
            }
        }, true);
        /* 调试入口：控制台可直接调 */
        try {
            window.__slToggleSettings = function () {
                var b = document.querySelector('[data-sl-settings]');
                if (!b) return '找不到齿轮按钮';
                toggleSettingsPanel(b);
                var p = document.querySelector('[data-sl-settings-panel]');
                return p ? ('面板 ' + p.style.display + ' ' + p.offsetWidth + 'x' + p.offsetHeight) : '面板未创建';
            };
        } catch (e) { /* 忽略 */ }
    }

    /* ======================================================================
       二·五、网校：剥掉"内联主题色"
       ----------------------------------------------------------------------
       网校把主题色写在**内联 style** 上（用户 DevTools 实证）：
           <nav class="lfe-body" style="background-color: rgb(52,73,94); color: rgb(221,221,221)">
           <main class="wrapped lfe-body" style="background-color: rgb(239,239,239)">
           <div  class="wrapped lfe-body" style="background-color: rgb(51,51,51)">
       内联样式只有 !important 能压，而本项目**不允许对 color 用 !important**
       （那会把彩底标签的白字压黑）。所以在网校这一侧改由脚本把这两个内联属性**删掉**，
       让样式表（含 light-dark()）接手 —— 这是"两边各做该做的事"。
       ★ 只删 background-color / background-image / color 这三个属性，其它内联样式不碰。
       ====================================================================== */
    var SCHOOL_STRIP_SEL = [
        'nav.lfe-body',
        '.main-container',
        '.wrapped.lfe-body',
        'main.wrapped.lfe-body',
        /* ★ 标签栏的**未选中项**也带内联 color（配深底导航用的浅色），
           浅色模式下会变成"浅字浅底"。这里一并剥掉，颜色交给样式表按属性给。
           注意**排除 .selected**：它的内联背景/文字色是状态色，必须原样保留。 */
        '.tab .items > li:not(.selected)',
        '.category .items > li:not(.selected)',
        /* ★ 首页那个 <main> 有时**没有 class**（两次 DevTools 截图不一致），
           所以除了 main.wrapped.lfe-body，还要按结构再列两条。 */
        '#app.lfe-vars > main',
        '.homepage-main > main'
    ].join(',');

    function stripInlineTheme() {
        if (!isSchool) return;
        var nodes = document.querySelectorAll(SCHOOL_STRIP_SEL);
        for (var i = 0; i < nodes.length; i++) {
            var el = nodes[i], st = el.style;
            if (!st) continue;
            // 状态项（选中标签等）的内联色必须保留
            if (el.classList && el.classList.contains('selected')) continue;
            if (st.backgroundColor) st.removeProperty('background-color');
            if (st.backgroundImage) st.removeProperty('background-image');
            if (st.color) st.removeProperty('color');
        }
    }

    /* ======================================================================
       三、切换：统一短过渡 + 切完立刻校准
       为什么不能直接切：本样式给大量元素挂了 0.25~0.5s 的 transition，
       各元素时长不一，切深浅时会"糊"好几帧，看起来又慢又像字色延迟。
       做法：切换那一帧给 <html> 加 .sl-theme-switching，样式里把**所有**元素的
       过渡统一压成 --sl-switch-duration（默认 .14s），切完就移除。
       对比度守卫放在过渡结束之后跑：过渡过程中 getComputedStyle 读到的是中间值，
       那时算对比度会算错（这一点也解释了为什么"晚一步"才变色的观感）。
       ====================================================================== */
    function switchMode(apply) {
        if (!root) { apply(); return; }
        /* ★ 先撤掉守卫上一轮写的内联色：
           那些颜色是 `!important` 的固定值，不参与过渡，
           切换瞬间会"跳"一下（用户：「切换的时候好奇怪」）。
           撤销后它们会按新的 data-sl-theme 走 CSS 过渡，
           过渡结束再由 runGuard() 重新按最终颜色修。 */
        try { resetGuardMarks(); } catch (e) { /* 忽略 */ }
        root.classList.add('sl-theme-switching');
        apply();
        var ms = switchDurationMs();
        setTimeout(function () {
            runGuard();                                   // 过渡已结束，读到的是最终颜色
            root.classList.remove('sl-theme-switching');
        }, ms + 20);
    }

    /* ======================================================================
       四、对比度守卫（只在深色下工作）
       思路：直接量"最终算出来的"前景色与最近的实心背景色，两边都亮或都暗就修前景色
             （保留色相，只调明度）。只处理"有直接文字子节点"的元素，数量级可控。
       ====================================================================== */
    function parseColor(str) {
        if (!str) return null;
        var m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.%]+))?\s*\)$/i.exec(str.trim());
        if (!m) return null;
        var a = m[4] === undefined ? 1 : (m[4].indexOf('%') >= 0 ? parseFloat(m[4]) / 100 : parseFloat(m[4]));
        return { r: +m[1], g: +m[2], b: +m[3], a: a };
    }

    function luminance(c) {
        var f = function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
        return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    }

    function contrastRatio(a, b) {
        var l1 = luminance(a), l2 = luminance(b);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    }

    function towardWhite(c, t) { return { r: c.r + (255 - c.r) * t, g: c.g + (255 - c.g) * t, b: c.b + (255 - c.b) * t, a: 1 }; }
    function towardBlack(c, t) { return { r: c.r * (1 - t), g: c.g * (1 - t), b: c.b * (1 - t), a: 1 }; }
    function toCss(c) { return 'rgb(' + Math.round(c.r) + ', ' + Math.round(c.g) + ', ' + Math.round(c.b) + ')'; }

    function effectiveBg(el) {
        var node = el;
        while (node && node.nodeType === 1) {
            var bg = parseColor(getComputedStyle(node).backgroundColor);
            if (bg && bg.a >= 0.5) return bg;
            node = node.parentElement;
        }
        return { r: 255, g: 255, b: 255, a: 1 };
    }

    function hasOwnText(el) {
        for (var n = el.firstChild; n; n = n.nextSibling) {
            if (n.nodeType === 3 && n.nodeValue && n.nodeValue.trim()) return true;
        }
        return false;
    }

    // SVG 里的文字（图表坐标轴、图例、数值）用的是 fill 而不是 color，
    // 所以必须单独处理 —— 否则"累积通过 / 200 / 100 / 0"这类坐标轴文字永远修不到。
    function isSvgText(el) {
        return el.namespaceURI === 'http://www.w3.org/2000/svg' &&
               (el.tagName === 'text' || el.tagName === 'tspan' || el.tagName === 'TEXT' || el.tagName === 'TSPAN');
    }

    function fixOne(el) {
        var cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none') return false;

        // ★ 洛谷给彩色标签（比赛类型 / 难度 / 来源…）用的是**内联样式**：
        //      style="background-color: rgb(255,193,22); color: rgb(51,51,51)"
        //   那是它按底色算出来的前景色（getForeground），语义正确。
        //   守卫若覆盖它，就会"把彩底上的字改成另一种颜色"（用户："字体颜色有问题"）。
        //   所以：**元素自己带内联 color 的一律不动**。
        //   （守卫自己写过的会带 data-sl-fixed，前面已经跳过了。）
        if (CONFIG.guardSkipInlineColor && el.style && el.style.color) return false;

        // ★ 彩色徽章 / 标签整棵子树一律不动（见上面 guardSkipColorChip 的说明）。
        //   用 closest 一次覆盖"徽章本身 + 它内部的文字节点"。
        if (CONFIG.guardSkipColorChip &&
            el.closest('.am-badge, [class*="lg-bg-"], [class*="lcolor-bg-"]')) return false;

        /* ★ 侧栏与顶栏是半透明玻璃面，effectiveBg() 拿不准它的实际底色：
           按对比度去算会把字改成灰（rgb(153,153,153)），
           完全不管又会露出洛谷写死的**黑色**（深色下看不清）。
           所以这些区域不算对比度，深色下直接给亮色。 */
        if (el.closest('.lside, .rside, .user-nav, nav.sidebar, .top-bar')) {
            var themeNow = '';
            try { themeNow = document.documentElement.getAttribute('data-sl-theme') || ''; } catch (e) { /* 忽略 */ }
            var isDarkNow = themeNow === 'dark' ||
                (themeNow !== 'light' && !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches));
            if (!isDarkNow) return false;
            var svgSide = el.namespaceURI === 'http://www.w3.org/2000/svg';
            var propSide = svgSide ? 'fill' : 'color';
            var fgSide = parseColor(svgSide ? cs.fill : cs.color);
            /* ★ 图标常常是 fill: currentColor，改父级 color 就够了；
               但也有直接写死 fill 的，所以两类都处理。 */
            var needFix = false;
            if (svgSide) {
                /* 纯图标元素（没有文字）：只要 fill 不是 currentColor 就得刷 */
                if (cs.fill !== 'none' && (!fgSide || luminance(fgSide) <= 0.45)) needFix = true;
            } else {
                if (fgSide && luminance(fgSide) <= 0.45) needFix = true;
            }
            if (!needFix) return false;
            el.style.setProperty(propSide, '#e7eaee', 'important');
            el.setAttribute('data-sl-fixed', '1');
            el.setAttribute('data-sl-prop', propSide);
            /* 图标里的 path 有时继承父级 fill，一并设上更保险 */
            if (svgSide && el.querySelectorAll) {
                var kids = el.querySelectorAll('path, circle, rect, polygon, line, g');
                for (var kk = 0; kk < kids.length; kk++) {
                    try { kids[kk].style.setProperty('fill', '#e7eaee', 'important'); } catch (e4) { /* 忽略 */ }
                }
            }
            return true;
        }
        if (parseFloat(cs.opacity) < 0.15) return false;

        var svg = isSvgText(el);
        var prop = svg ? 'fill' : 'color';
        var fg = parseColor(svg ? cs.fill : cs.color);
        if (!fg || fg.a < 0.5) return false;
        if (svg && (cs.fill === 'none' || cs.fill === '')) return false;

        var bg = effectiveBg(el);
        if (contrastRatio(fg, bg) >= CONFIG.guardMinRatio) return false;

        var bgLum = luminance(bg);
        var target = null;
        for (var i = 1; i <= 10 && !target; i++) {
            var cand = bgLum < 0.5 ? towardWhite(fg, i / 10) : towardBlack(fg, i / 10);
            if (contrastRatio(cand, bg) >= (CONFIG.guardTargetRatio || CONFIG.guardMinRatio + 0.5)) target = cand;
        }
        if (!target) target = bgLum < 0.5 ? { r: 238, g: 242, b: 247, a: 1 } : { r: 31, g: 35, b: 41, a: 1 };

        el.style.setProperty(prop, toCss(target), 'important');
        el.setAttribute('data-sl-fixed', '1');
        el.setAttribute('data-sl-prop', prop);        // 还原时要知道当初改的是哪个属性
        return true;
    }

    // 复位：把之前守卫写过的内联色全部撤掉，让它们按**当前规则**重新判定。
    // 本轮新增了"跳过内联 color"的规则，但旧版本已经往彩底标签上写过颜色 ——
    // 不撤掉的话，那些标签即使刷新也还是错的（内联 !important 会一直赢）。
    function resetGuardMarks() {
        var fixed = document.querySelectorAll('[data-sl-fixed]');
        for (var k = 0; k < fixed.length; k++) {
            try {
                fixed[k].style.removeProperty(fixed[k].getAttribute('data-sl-prop') || 'color');
                fixed[k].removeAttribute('data-sl-fixed');
                fixed[k].removeAttribute('data-sl-prop');
            } catch (e) { /* 单个失败不影响 */ }
        }
    }

    function runGuard() {
        if (!CONFIG.contrastGuard || !isMain) return 0;
        if (!isDarkNow()) {
            var fixed = document.querySelectorAll('[data-sl-fixed]');
            for (var k = 0; k < fixed.length; k++) {
                fixed[k].style.removeProperty(fixed[k].getAttribute('data-sl-prop') || 'color');
                fixed[k].removeAttribute('data-sl-fixed');
                fixed[k].removeAttribute('data-sl-prop');
            }
            return 0;
        }
        var all = document.querySelectorAll('body *');
        var n = 0, limit = Math.min(all.length, CONFIG.guardMaxNodes);
        for (var i = 0; i < limit; i++) {
            var el = all[i];
            if (el.hasAttribute('data-sl-fixed')) continue;
            var tag = el.tagName;
            if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'PATH' || tag === 'svg') continue;
            if (!hasOwnText(el)) continue;
            try { if (fixOne(el)) n++; } catch (e) { /* 单个失败不影响整体 */ }
        }
        if (CONFIG.debug && n) console.debug('[smart-luogu] 对比度守卫修正了 ' + n + ' 处文字颜色');
        return n;
    }

    var guardTimer = null;
    function scheduleGuard(delay) {
        if (!CONFIG.contrastGuard) return;
        if (guardTimer) clearTimeout(guardTimer);
        guardTimer = setTimeout(function () {
            guardTimer = null;
            if ('requestIdleCallback' in window) requestIdleCallback(runGuard, { timeout: 800 });
            else runGuard();
        }, delay === undefined ? CONFIG.mutationDelay : delay);
    }

    /* ======================================================================
       五、启动
       ====================================================================== */
    // document-start 阶段 <html> 可能还没建好，等它出现就立刻写属性（深色用户不闪白）
    /* ======================================================================
       六·二、个人主页「比赛等级分趋势图」的浮窗：位置改成"跟着指针"
       ----------------------------------------------------------------------
       背景（用户多轮实测 + 控制台诊断，样式侧已尽力但无法解决）：
         该图浮窗由 Chart.js + Vue 组件 UserEloChartTooltip 渲染为 div.tooltip，
         它的 inline style 由组件按**文档坐标**写入：
             left = canvas.rect.left + pageXOffset + caretX
             top  = canvas.rect.top  + pageYOffset + caretY - height/2
         但其 absolute 包含块并非文档 —— 13 条实采记录联立解出的包含块原点稳定落在
         图表卡片附近，于是"文档坐标"被当成"卡内坐标"使用，浮窗整体偏出视口：
             实测 rect(视口).y ≈ 2066，而视口高度只有 668 ⇒ 永远看不见。
       样式侧试过并已回滚：清 backdrop-filter/filter/transform/contain/will-change/isolation、
         放开祖先 overflow、把卡片改 static（后者把卡片撑满整屏）。
       ⇒ 这里走"指针驱动"：把浮窗钉成 position: fixed（其包含块为视口；祖先已确认没有任何
         transform / filter / backdrop-filter，不会被别的元素捕获），left/top 每 120ms 按当前
         指针位置写一次（右下 14px，并做视口内收边）。
       作用域：只认 div.tooltip（站内只有该组件用它），元素被 Vue 重建时幂等重设；
               其它页面与组件零影响。
       ====================================================================== */
    function fixEloTooltip() {
        /* ★ 第三版（终结版）—— 不抢样式，改成"搬家"。
           历史：
             v1 跟着鼠标写 left/top → 用户「咋飞这么远」（Chart.js 的 caret 指数据点，不是鼠标）；
             v2 保留洛谷原坐标再换算 → 仍不准，且实测出现"位置飘忽 / 挡住内容"，
                根因是**在跟 Vue 抢 inline style**（洛谷每次 hover 都重写 left/top，我也写，胜负不定）。
           v3 思路：不动样式，只把浮窗**搬出所有定位祖先**。
             洛谷组件的坐标算法是：left/top = canvas.rect + pageXOffset/pageYOffset + caret
             —— 也就是**文档坐标**，本来就完全正确；
             只因 .tooltip 的 absolute 包含块是图表卡片（卡片带 position: relative），
             这份文档坐标被当成"卡内坐标"用，才整体错位到视口之外。
             把它移到 <html> 下（html 不是定位祖先）后，包含块就是初始包含块＝文档，
             洛谷的坐标立刻正确 —— 我们一行样式都不需要改，也不会与 Vue 打架。
           ★ 幂等 + 低频（200ms）：元素被 Vue 重建时会被再搬一次；已在 <html> 下则什么都不做。
           ★ 只认 div.tooltip（站内只有该组件用它），对其它页面与组件零影响。 */
        function hoist() {
            var t = document.querySelector("div.tooltip");
            if (!t) return;
            if (t.parentNode !== document.documentElement) {
                document.documentElement.appendChild(t);
            }
        }
        setInterval(hoist, 500);   // 只在有浮窗时才有实际动作
    }

    /* ======================================================================
       背景图：样式没写死时，抓洛谷主题商店设置的背景图顶上
       ----------------------------------------------------------------------
       规则（用户要求）：
         · 样式里 --sl-bg-image **写了值** ⇒ 一律不动，脚本完全不插手；
         · 样式里留空 ⇒ 读 .theme-page 上的 --theme-body-image（洛谷把主题图放这里，
           实测：.theme-page { --theme-body-image: url("…/luogu4-bg-l.jpg") }，
           真正画图的是 .theme-page::before，而 html 上取不到这个变量）；
         · 连主题图也没有 ⇒ 用它自己的官方默认图（浅/深两张）。
       把结果写到 <html> 的行内 --sl-bg-active，样式那边画布用
       var(--sl-bg-active, var(--sl-bg-image)) 消费它。
       ====================================================================== */
    var BG_CACHE_KEY = 'sl-theme-bg-image';
    // 洛谷自己的默认中景图：用户把主题里的地址**清空**时要回滚到它（用户：「地址如果是空的要回滚成默认」）。
    var BG_FALLBACK_LIGHT = 'url("https://cdn.luogu.com.cn/images/bg/fe/luogu4-bg-l.jpg")';
    var BG_FALLBACK_DARK  = 'url("https://cdn.luogu.com.cn/images/bg/fe/luogu4-bg-d.jpg")';
    // 跨域名共享的缓存读写：优先用篡改猴的 GM 存储（www 与 class 两个域名能互相看到）。
    // ★ 只用**同步**的旧式 GM_getValue / GM_setValue：新式的 getValue / setValue（挂在 GM 对象上）返回 Promise，
    //   这个读取函数是同步的，拿到 Promise 会直接当 URL 用而坏掉。
    // 没有 GM 时退回本域名的 localStorage。
    function bgCacheGet() {
        try { if (typeof GM_getValue === 'function') return GM_getValue(BG_CACHE_KEY, '') || ''; } catch (e) { /* 忽略 */ }
        return lsGet(BG_CACHE_KEY, '');
    }
    function bgCacheSet(v) {   // v 传空串 = 作废这条缓存
        try { if (typeof GM_setValue === 'function') { GM_setValue(BG_CACHE_KEY, v); return; } } catch (e) { /* 忽略 */ }
        lsSet(BG_CACHE_KEY, v);
    }   // 记下最近一次从主题读到的中景图 URL（首页没有 .theme-page，靠它兜）

    /* 当前页地址，用来判断 SPA 是否换了页面 */
    var bgLastHref = '';

    function syncThemeBackground() {
        try {
            var el = document.documentElement;
            if (!el) return;
            // ① 样式里写死了 --sl-bg-image ⇒ 撤掉我们写过的值，交回样式
            var own = getComputedStyle(el).getPropertyValue('--sl-bg-image').trim();
            if (own && own !== 'none') { el.style.removeProperty('--sl-bg-active'); return; }

            var url = '';
            var useDefault = false;   // 主题里地址被清空时要回滚默认图
            if (isMain) {
                // ② 主站：**每次页面更新都先把缓存作废，然后重新拉一次中景图**（用户要求），
                //    保证缓存里始终是"主站最近一次看到的真实值"。
                //    判据用地址变化：SPA 换页 / 首屏都算一次更新；同一个页面内 300ms 的高频调用不作废。
                // ★ 页面更新时**重新拉一次**中景图，但**不要先把缓存清空** ——
                //   首轮 .theme-page 还没渲染，清空后读不到就只能退到官方兜底图，
                //   用户会看到「默认图闪一瞬间」。这里改成：先用手上的缓存，
                //   本页抓到新值就覆盖它（主题真变了下一轮就换过来）。
                if (bgLastHref !== location.href) bgLastHref = location.href;
                // 洛谷把主题值**内联**写在 .theme-page 的 style 属性上
                // （实测：style="--theme-body-back:#f0f4fa; --theme-body-image:url(...)"），
                // 所以先读属性（快、不等渲染），再退回计算值。
                var tp = document.querySelector('.theme-page');
                if (!tp) {
                    // ★ 情形 A：这一页**根本没有** .theme-page（旧首页），或新前端还没渲染出来。
                    //   此时若写默认图，会先闪一下默认图再被真图替换 ⇒ 所以只用手上的缓存；
                    //   缓存也空就什么都不写（画布只剩底色）。
                    url = bgCacheGet() || '';
                } else {
                    var raw = String(tp.getAttribute('style') || '');
                    var m = /--theme-body-image:\s*url\((['"]?)(.*?)\1\)/.exec(raw);
                    if (!m) m = /url\((['"]?)(.*?)\1\)/.exec(getComputedStyle(tp).getPropertyValue('--theme-body-image') || '');
                    url = m && m[2] ? m[2] : '';
                    if (url) {
                        bgCacheSet(url);                              // 抓到了就刷新缓存
                    } else {
                        // ★ 情形 B：.theme-page 在，但里面**没有图** —— 用户在主题里把地址清空了。
                        //   这时要回滚成洛谷自己的默认中景图（用户：「地址如果是空的要回滚成默认」），
                        //   并把缓存清掉，免得别处（首页 / 网校）继续用旧地址。
                        bgCacheSet('');
                        url = '';
                        useDefault = true;
                    }
                }
            } else {
                // ③ 网校：**不复用抓取逻辑，直接复用主站留下的缓存**（用户要求）。
                url = bgCacheGet() || '';
            }

            // ④ 缓存也没有 ⇒ 洛谷官方默认图（浅 luogu4-bg-l / 深 luogu4-bg-d）
            // ① 拿到了地址 ⇒ 用它；
            // ② 主题里被清空 ⇒ 回滚成洛谷默认中景图（useDefault）；
            // ③ 页面还没渲染出来又没有缓存 ⇒ 什么都不写，避免先闪一下默认图。
            var want = url ? 'url("' + url + '")' : (useDefault ? (isDarkNow() ? BG_FALLBACK_DARK : BG_FALLBACK_LIGHT) : '');
            if (!want) { if (el.style.getPropertyValue('--sl-bg-active')) el.style.removeProperty('--sl-bg-active'); return; }
            if (el.style.getPropertyValue('--sl-bg-active') !== want) el.style.setProperty('--sl-bg-active', want);
        } catch (e) { /* 忽略 */ }
    }
    /* .theme-page 一出现就同步背景：它是背景图的载体，等它比等轮询快得多
       （洛谷是 Vue 渲染，通常在 DCL 之后 100~300ms 内出现）。
       不设默认背景，只负责尽快把真实地址换上。 */
    function watchThemePage() {
        if (!isMain || !window.MutationObserver) return;
        var fired = false;
        var pending = 0;
        var mo = new MutationObserver(function () {
            if (fired || pending) return;
            pending = setTimeout(function () {
                pending = 0;
                if (fired) return;
                if (!document.querySelector('.theme-page')) return;
                fired = true;
                try { mo.disconnect(); } catch (e) { /* 忽略 */ }
                syncThemeBackground();
            }, 30);
        });
        try {
            mo.observe(document.documentElement, { childList: true, subtree: true });
        } catch (e) { return; }
        /* 20 秒后无论找没找到都停掉，别让观察器长期挂着 */
        setTimeout(function () { try { mo.disconnect(); } catch (e) { /* 忽略 */ } }, 20000);
    }

    /* ======================================================================
       主题编辑器（/theme/…）微调
       ----------------------------------------------------------------------
       用户要求两件事：
         ① 把「卡片毛玻璃」那一行**隐藏**（它会让渲染不对，默认的「标准」才是对的）；
         ② 把「中景图片」这个描述的文案改成「背景图」。
       做法：编辑器里这两处都没有能稳定指向它们的类名（那一行只是 .l-form-layout，
             和「中景淡出」等同级同构），所以按**文案**定位，只在 /theme/ 路径下动手。
       ====================================================================== */
    // 要整行隐藏的设置项（按文案**前缀**匹配 —— 标题里常带当前值，如「渐变角度（0°）」）：
    // 这些都是背景图相关的调节项，美化自己管背景，留着只会互相冲突（用户：「这些设置都没用，
    // 为防止冲突，删掉隐藏」）。
    var THEME_HIDE_PREFIX = [
        '卡片毛玻璃',   // 必须先拉回「标准」再隐藏（美化是照标准写的）
        '渐变角度',
        '中景亮度',
        '中景淡出',
        '图片重复',
        '图片尺寸',
        '图片位置',     // 覆盖「图片位置 X（0%）」与「图片位置 Y（0%）」两项
        '背景底色',     // 用户：这些设置也没用，隐掉
        '中景颜色',
        '文字颜色',     // 在「亮色导航」块里（Logo 颜色保留，那一项有用）
        '亮色主体',     // 这一块的标题（下面两项也各自隐藏）
    ];
    var THEME_RENAME = { '中景图片': '背景图' };  // 文案替换

    function tweakThemeEditor() {
        if (!/\/theme(\/|$)/.test(location.pathname)) return;
        try {
            // ★ 扫全页：原来限定在 .adjust-bars / .l-form-layout 里，漏掉了「中景图片」那个 label
            // ★ 选择器必须带上 .image-label > span：那个「中景图片」是**裸 span**，没有 lfe-caption 类
            //   （结构：div.image-label > span + div.image-switch；它带 data-v-* 哈希，项目禁用，只能用结构定位）
            var labels = document.querySelectorAll('.lfe-caption, .lfe-h3, label, .image-label > span');
            for (var i = 0; i < labels.length; i++) {
                var el = labels[i];
                var txt = (el.textContent || '').trim();
                var hit = false;
                for (var p = 0; p < THEME_HIDE_PREFIX.length; p++) {
                    if (txt.indexOf(THEME_HIDE_PREFIX[p]) === 0) { hit = true; break; }
                }
                if (hit) {
                    // 找到承载这一行的那层（.l-form-layout 是那一行的容器）
                    // ★ 取「最小单元」：从 label 逐级向上，选第一个内部**只含这一个 .lfe-caption** 的祖先。
                    //   直接 closest('.l-form-layout') 会踩坑 —— 区块标题 .lfe-h3 不在 .l-form-layout 里，
                    //   上溯会命中包住整块的大容器，把一整块设置全隐藏（用户：「会闪一下然后啥都没了」）。
                    var row = null;
                    if (el.classList.contains('lfe-h3')) {
                        row = el;                      // 区块标题：只隐藏它自己
                    } else {
                        var cur = el.parentElement;
                        while (cur && cur !== document.body) {
                            if (cur.querySelectorAll('.lfe-caption').length <= 1) { row = cur; break; }
                            cur = cur.parentElement;
                        }
                        if (!row) row = el.parentElement;   // 兜底：至少别动到更大的容器
                    }
                    // ★ 关键：先把档位拉回「标准」再隐藏。本项目的美化是照「标准」写的，
                    //   用户若曾选过「关闭 / 轻量」，光是隐藏那一行并不会把值改回来，渲染照样不对。
                    //   做法：在行内找到文案含「标准」的那个单选项，只有它没被选中时才模拟点它一次
                    //   （用 label.click() 走洛谷自己的交互，避免直接改状态与 Vue 不同步；
                    //     点了也只是改了编辑器里的待保存状态，仍需用户点「应用主题」才生效）。
                    if (row) {
                    // ★「文字颜色」特例：它同时影响图标；而深色模式下不管选什么颜色，
                    //   最后都会渲染成白色 —— 与其留着一个改了也没用的颜色选择器，
                    //   不如把它固定回默认的白色，再把这一项隐藏（用户要求）。
                    if (txt.indexOf('文字颜色') === 0) {
                        var colorInputs = row.querySelectorAll('input[type="color"], input[type="text"], input');
                        for (var c = 0; c < colorInputs.length; c++) {
                            var ci = colorInputs[c];
                            var cur = String(ci.value || '').trim().toLowerCase();
                            if (cur && cur !== '#ffffff' && cur !== 'rgb(255, 255, 255)') {
                                try { ci.value = '#ffffff'; } catch (e2) { /* 忽略 */ }
                                try { ci.dispatchEvent(new Event('input', { bubbles: true })); } catch (e2) { /* 忽略 */ }
                                try { ci.dispatchEvent(new Event('change', { bubbles: true })); } catch (e2) { /* 忽略 */ }
                            }
                        }
                    }
                    // 只有「卡片毛玻璃」需要先把档位拉回「标准」
                    if (txt.indexOf('卡片毛玻璃') === 0) {
                        var labels2 = row.querySelectorAll('label');
                        for (var k = 0; k < labels2.length; k++) {
                            if ((labels2[k].textContent || '').indexOf('标准') < 0) continue;
                            var radio = labels2[k].querySelector('input[type="radio"]');
                            var checked = radio ? radio.checked : /checked|active|selected/.test(labels2[k].className);
                            if (!checked) { try { labels2[k].click(); } catch (e) { /* 忽略 */ } }
                            break;
                        }
                    }
                    if (row && row.style.display !== 'none') row.style.display = 'none';
                }
                if (THEME_RENAME[txt] && el.children.length === 0) el.textContent = THEME_RENAME[txt];
            }
            }
        } catch (e) { /* 忽略 */ }
    }
    /* ======================================================================
       文章广场 / 个人主页文章列表：深色下的标题内联黑字
       ----------------------------------------------------------------------
       实测：标题是 .l-card .row.title 下的无类名 <a>，洛谷把 color 内联写成
       rgba(0, 0, 0, 0.85)。内联色赢过任何选择器，而项目铁律不许在样式里写
       color: … !important，所以只能由脚本直接改内联值。
       做法：深色时记下原值再改成主题文字色；浅色时把原值写回（幂等，可反复调用）。
       ====================================================================== */
    var DARK_ARTICLE_SEL = ".l-card .row.title > a";

    function fixDarkArticleText() {
        try {
            if (!isMain) return;
            var dark = isDarkNow();
            var links = document.querySelectorAll(DARK_ARTICLE_SEL);
            for (var i = 0; i < links.length; i++) {
                var a = links[i];
                var inline = a.style.color || '';
                if (dark) {
                    var cs = getComputedStyle(document.documentElement);
                    var want = cs.getPropertyValue('--lg-text').trim() || '#f7fafc';
                    // 记下洛谷的原始内联值（只记一次），再换掉
                    if (!a.dataset.slOrigColor && inline) a.dataset.slOrigColor = inline;
                    if (a.style.color !== want) a.style.color = want;
                } else if (a.dataset.slOrigColor) {
                    // 回到浅色：把洛谷原来的内联值写回去
                    if (a.style.color !== a.dataset.slOrigColor) a.style.color = a.dataset.slOrigColor;
                }
            }
        } catch (e) { /* 忽略 */ }
    }
/* ==SELF-CONTAINED-STYLE-BEGIN== */
    // ★ 打包进来的样式（由 evidence/脚本与语料/build_userscript.mjs 生成，不要手改）。
    //   主站那三块 @-moz-document 合并成 CSS_MAIN，网校那一块合并成 CSS_SCHOOL。
    //   Stylus 的配色占位符已替换成 "light dark"（跟随系统），配色仍由下面的三态开关接管。
var CSS_MAIN = "@@BUNDLE:CSS_MAIN@@";
    var CSS_SCHOOL = "@@BUNDLE:CSS_SCHOOL@@";

    var STYLE_ID = 'bigballofmud-luogu-selfstyle';

    /* 把样式塞进文档。@run-at document-start 时 head 往往还不存在，
       所以插到 documentElement（<html>）上 —— 浏览器照样会解析它，而且比 Stylus 还早，不会 FOUC。 */
    function injectStyle() {
        try {
            if (document.getElementById(STYLE_ID)) return;
            var parent = document.head || document.documentElement;
            if (!parent) return;
            var el = document.createElement('style');
            el.id = STYLE_ID;
            el.textContent = isMain ? CSS_MAIN : CSS_SCHOOL;
            parent.appendChild(el);
        } catch (e) { /* 忽略 */ }
    }

    // 尽早注一次；documentElement 还没出来就等它出来（用 MutationObserver 兜底一次）。
    injectStyle();
    if (typeof document.getElementById === 'function' && !document.getElementById(STYLE_ID)) {
        try {
            var styleBootstrap = new MutationObserver(function () {
                if (document.documentElement) { injectStyle(); }
                if (document.getElementById(STYLE_ID)) styleBootstrap.disconnect();
            });
            styleBootstrap.observe(document, { childList: true, subtree: true });
        } catch (e) { /* 忽略 */ }
    }
/* ==SELF-CONTAINED-STYLE-END== */

    /* ======================================================================
       边缘折射（按 WebLiquidGlass 的 glass-filter.ts 重写）
       ----------------------------------------------------------------------
       链路：圆角矩形 SDF → 位移图（R=dx / G=dy / 中性 128）→ feImage +
             feDisplacementMap → backdrop-filter: <原有滤镜> url(#id)

       性能要点（README §11 实测：20 条整宽玻璃行 8.5fps，去掉 url() 就 63fps）：
         · 位移图按 (w,h,r) 缓存 —— 同尺寸的面共用一张；
         · 面积上限 490000，超过直接跳过（大面最贵）；
         · 只扫 rim 带：每行只遍历可能落在带内的 x 区间；
         · 复用一张 canvas 编码，避免每次新建 + 重新分配；
         · 一次性挂载，滚动不重算。
       ====================================================================== */
    /* ======================================================================
       AI 回复生成（DeepSeek）
       ----------------------------------------------------------------------
       讨论版 / 回复编辑器「发表」按钮左侧加一个「AI 生成」：
       读当前讨论的标题与正文作上下文，调 DeepSeek 生成 Markdown 回复，
       按洛谷语法拼上徽标、模型与时间，再写回编辑器。

       API key 只存 localStorage（sl-ai-key），**不写进脚本**；
       模型名存 sl-ai-model，默认 deepseek-chat。
       ====================================================================== */
    var AI_KEY_STORE = 'sl-ai-key';
    var AI_MODEL_STORE = 'sl-ai-model';
    var AI_ENDPOINT = 'https://api.deepseek.com/chat/completions';

    function aiPad(n) { return (n < 10 ? '0' : '') + n; }

    /* 徽标：洛谷的 Markdown 渲染器不接受 data: URI（预览里直接裂图），
       所以用一张可外链的 https 图片（用户上传到图床的 DeepSeek 官方 logo）。 */
    var AI_LOGO_URL = 'https://free.picui.cn/free/1385/2026/11/08/6af051d069a03.png';

    function aiModel() { return lsGet(AI_MODEL_STORE, 'deepseek-flash'); }

    function aiNow() {
        var d = new Date();
        return d.getFullYear() + '-' + aiPad(d.getMonth() + 1) + '-' + aiPad(d.getDate()) +
            ' ' + aiPad(d.getHours()) + ':' + aiPad(d.getMinutes());
    }


    /* ======================================================================
       网易云扫码登录
       ----------------------------------------------------------------------
       走的是网易云的公开接口（不需要开放平台资质）：
         POST /api/login/qrcode/unikey          {type:1}  → {unikey}
         二维码内容：https://music.163.com/login?codekey=<unikey>
         POST /api/login/qrcode/client/login    {key, type:1}
           code 801 待扫 / 802 已扫待确认 / 803 成功
       803 时服务端会 Set-Cookie: MUSIC_U=…，这里是登录态的全部。
       Cookie 只存 localStorage，用于后续下载音频时带上。
       ====================================================================== */
    /* 统一的日志出口：优先写进播放器日志面板，退回 console。 */
    function slLog(tag, msg, data) {
        try {
            if (typeof window.__slLog === 'function') { window.__slLog(tag, msg, data); return; }
        } catch (e) { /* 忽略 */ }
        try { console.log('[bom] ' + msg, data || ''); } catch (e2) { /* 忽略 */ }
    }

    var NCM_COOKIE_STORE = 'sl-ncm-cookie';
    var NCM_REFERER = 'https://music.163.com/';

    function ncmCookie() { return lsGet(NCM_COOKIE_STORE, ''); }

    /* ★ Cookie 是浏览器禁止脚本设置的请求头：GM_xmlhttpRequest 里写 headers.Cookie
       会被静默丢掉。所以用 GM_cookie 把它写进浏览器（music.163.com 域），
       之后同域请求会自动携带。 */
    function ncmSyncCookieToBrowser() {
        var ck = ncmCookie();
        if (!ck) return;
        var m = /MUSIC_U=([^;]+)/.exec(ck);
        if (!m) return;
        try {
            if (typeof GM_cookie !== 'undefined' && GM_cookie.set) {
                GM_cookie.set({
                    url: 'https://music.163.com',
                    name: 'MUSIC_U',
                    value: m[1],
                    path: '/',
                    domain: '.music.163.com',
                    secure: true
                }, function () { /* 忽略 */ });
            }
        } catch (e) { /* 忽略 */ }
    }
    /* 播放器是独立的 IIFE，通过这个函数拿登录态（没有登录时返回空串）。 */
    try { window.__slNcmCookie = ncmCookie; } catch (e) { /* 忽略 */ }
    /* 播放器的登录按钮通过这两个入口调过来（二维码/账号卡片都画在主页面）。 */
    try { window.__slNcmLogin = ncmStartLogin; } catch (e) { /* 忽略 */ }
    /* 播放器里的「设置」按钮从这里进来（顶栏齿轮在部分页面点不开）。 */

    try { window.__slNcmAccount = ncmShowAccount; } catch (e) { /* 忽略 */ }
    /* 沙箱与页面 window 可能不是同一个，两个都挂上 */
    try { if (typeof unsafeWindow !== 'undefined') { unsafeWindow.__slNcmLogin = ncmStartLogin; unsafeWindow.__slNcmAccount = ncmShowAccount; } } catch (e) { /* 忽略 */ }

    function ncmReq(method, url, body, extraHeaders) {
        return new Promise(function (resolve) {
            try {
                var h = {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'Referer': NCM_REFERER,
                    'Origin': 'https://music.163.com',
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0'
                };
                if (extraHeaders) {
                    Object.keys(extraHeaders).forEach(function (k) { h[k] = extraHeaders[k]; });
                }
                GM_xmlhttpRequest({
                    method: method,
                    url: url,
                    /* ★ 显式要求带上浏览器 cookie：GM_xmlhttpRequest 在某些版本里
                       默认不带，导致登录态读不到（账号接口一直「读不到账号信息」）。 */
                    anonymous: false,
                    headers: h,
                    data: body || '',
                    timeout: 20000,
                    onload: function (res) {
                        resolve({ status: res.status, text: res.responseText || '', headers: res.responseHeaders || '' });
                    },
                    onerror: function () { resolve(null); },
                    ontimeout: function () { resolve(null); }
                });
            } catch (e) { resolve(null); }
        });
    }

    /* 从浏览器读 MUSIC_U。
       ★ 为什么不用响应头：Set-Cookie 属于 forbidden response header，
       GM_xmlhttpRequest 的 responseHeaders 里根本不会有它。
       但扫码轮询的请求走的是浏览器网络栈，服务端给的 Set-Cookie 会被浏览器自动收下，
       所以直接问浏览器要。 */
    function ncmReadCookieFromBrowser() {
        return new Promise(function (resolve) {
            try {
                if (typeof GM_cookie === 'undefined' || !GM_cookie.list) { resolve(''); return; }
                GM_cookie.list({ domain: '.music.163.com' }, function (cookies) {
                    try {
                        var arr = cookies || [];
                        for (var i = 0; i < arr.length; i++) {
                            if (arr[i] && arr[i].name === 'MUSIC_U' && arr[i].value) {
                                resolve('MUSIC_U=' + arr[i].value);
                                return;
                            }
                        }
                        resolve('');
                    } catch (e) { resolve(''); }
                });
            } catch (e) { resolve(''); }
        });
    }

    /* 从响应头里抠出 MUSIC_U（保留兜底，虽然通常拿不到） */
    function ncmExtractCookie(headers) {
        var m = /set-cookie:[^\r\n]*MUSIC_U=([^;\r\n]+)/i.exec(headers || '');
        if (m) return 'MUSIC_U=' + m[1];
        /* 有些情况下合并成一行，再用宽松匹配兜一次 */
        var m2 = /MUSIC_U=([^;\s]+)/.exec(headers || '');
        return m2 ? 'MUSIC_U=' + m2[1] : '';
    }

    /* 弹一个居中的登录卡片，返回 { close, setText } */
    function ncmCard() {
        var old = document.getElementById('sl-ncm-card');
        if (old) old.remove();
        var box = document.createElement('div');
        box.id = 'sl-ncm-card';
        box.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2147483000;width:300px;padding:18px;border-radius:18px;background:light-dark(rgba(255,255,255,.72),rgba(28,30,38,.72));color:var(--lg-text,#222);backdrop-filter:blur(24px) saturate(1.6);-webkit-backdrop-filter:blur(24px) saturate(1.6);border:1px solid light-dark(rgba(255,255,255,.75),rgba(255,255,255,.14));box-shadow:0 16px 48px rgba(0,0,0,.22), inset 0 1px 0 rgba(255,255,255,.45);font:14px/1.5 system-ui,sans-serif;text-align:center';
        box.innerHTML = '<div style="font-weight:600;margin-bottom:10px">网易云扫码登录</div>' +
            '<div id="sl-ncm-qr" style="width:200px;height:200px;margin:0 auto;display:flex;align-items:center;justify-content:center;color:#888">加载中…</div>' +
            '<div id="sl-ncm-tip" style="margin-top:10px;color:#666;min-height:20px">正在获取二维码</div>' +
            '<button id="sl-ncm-close" style="margin-top:12px;padding:6px 16px;border-radius:8px;border:1px solid #ddd;background:#f5f5f5;cursor:pointer">关闭</button>';
        document.body.appendChild(box);
        var tip = box.querySelector('#sl-ncm-tip');
        var qr = box.querySelector('#sl-ncm-qr');
        function close() { try { box.remove(); } catch (e) { /* 忽略 */ } }
        box.querySelector('#sl-ncm-close').addEventListener('click', close);
        return {
            box: box, qr: qr, tip: tip,
            close: close,
            text: function (t) { tip.textContent = t; }
        };
    }


    /* 取当前登录账号（需要 MUSIC_U）。失败返回 null。 */
    function ncmFetchAccount() {
        var ck = ncmCookie();
        if (!ck) return Promise.resolve(null);
        /* 先把 MUSIC_U 同步进浏览器，再请求（Cookie 头会被浏览器丢掉）。 */
        ncmSyncCookieToBrowser();
        return ncmReq('GET', 'https://music.163.com/api/nuser/account/get').then(function (r) {
            if (!r || r.status !== 200) return null;
            try {
                var j = JSON.parse(r.text);
                return (j && (j.profile || (j.data && j.data.profile))) || null;
            } catch (e) { return null; }
        });
    }

    /* 拉该账号的歌单列表。 */
    function ncmFetchPlaylists(uid) {
        var ck = ncmCookie();
        if (!ck || !uid) return Promise.resolve([]);
        ncmSyncCookieToBrowser();
        return ncmReq('GET', 'https://music.163.com/api/user/playlist?uid=' + encodeURIComponent(uid) +
            '&limit=20&offset=0').then(function (r) {
            if (!r || r.status !== 200) return [];
            try { return (JSON.parse(r.text) || {}).playlist || []; } catch (e) { return []; }
        });
    }

    /* 账号信息弹窗。 */
    function ncmShowAccount() {
        var old = document.getElementById('sl-ncm-account');
        if (old) { old.remove(); return; }
        var box = document.createElement('div');
        box.id = 'sl-ncm-account';
        box.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2147483000;width:300px;padding:18px;border-radius:18px;background:light-dark(rgba(255,255,255,.72),rgba(28,30,38,.72));color:var(--lg-text,#222);backdrop-filter:blur(24px) saturate(1.6);-webkit-backdrop-filter:blur(24px) saturate(1.6);border:1px solid light-dark(rgba(255,255,255,.75),rgba(255,255,255,.14));box-shadow:0 16px 48px rgba(0,0,0,.22), inset 0 1px 0 rgba(255,255,255,.45);font:14px/1.5 system-ui,sans-serif;text-align:center'.replace('text-align:center', 'text-align:left') + ';font:14px/1.6 system-ui,sans-serif';
        box.innerHTML = '<div style="font-weight:600;margin-bottom:12px">网易云账号</div>' +
            '<div id="sl-ncm-acc-body" style="color:#888">读取中…</div>' +
            '<div style="margin-top:14px;display:flex;gap:8px;justify-content:flex-end">' +
            '<button id="sl-ncm-logout" style="padding:6px 14px;border-radius:8px;border:1px solid #f3c2c2;background:#fff5f5;color:#c33;cursor:pointer">退出登录</button>' +
            '<button id="sl-ncm-acc-close" style="padding:6px 14px;border-radius:8px;border:1px solid #ddd;background:#f5f5f5;cursor:pointer">关闭</button>' +
            '</div>';
        document.body.appendChild(box);
        box.querySelector('#sl-ncm-acc-close').addEventListener('click', function () { box.remove(); });
        box.querySelector('#sl-ncm-logout').addEventListener('click', function () {
            try { localStorage.removeItem(NCM_COOKIE_STORE); } catch (e) { /* 忽略 */ }
            slLog('ui', '网易云已退出登录');
            box.remove();
        });

        var body = box.querySelector('#sl-ncm-acc-body');
        ncmFetchAccount().then(function (p) {
            if (!p) { body.innerHTML = '读不到账号信息（Cookie 可能已失效）'; return; }
            var avatar = p.avatarUrl || '';
            var nick = p.nickname || '（无昵称）';
            var uid = p.userId || '';
            /* 网易云 vipType 的取值：
               0 无 / 10-11 音乐包 / 100-101 黑胶 VIP / 110-111 黑胶 SVIP */
            var vt = Number(p.vipType) || 0;
            var vip = '普通';
            if (vt >= 110) vip = 'SVIP';
            else if (vt >= 100) vip = 'VIP';
            else if (vt >= 10) vip = '音乐包';
            body.innerHTML =
                '<div style="display:flex;align-items:center;gap:12px;color:#222">' +
                (avatar ? '<img src="' + avatar.replace(/"/g, '&quot;') + '" style="width:48px;height:48px;border-radius:50%;object-fit:cover">' : '') +
                '<div><div style="font-weight:600">' + String(nick).replace(/</g, '&lt;') + '</div>' +
                '<div style="color:#888;font-size:12px">UID ' + uid + ' · ' + vip + '</div></div></div>' +
                (p.signature ? '<div style="margin-top:10px;color:#666;font-size:12px">' + String(p.signature).replace(/</g, '&lt;') + '</div>' : '');
            slLog('ui', '网易云账号信息', { uid: uid, nickname: nick });
            /* 顺带列出该账号的歌单（最多 20 个），点一下就能导入 */
            ncmFetchPlaylists(uid).then(function (list) {
                if (!list.length) return;
                var html = '<div style="margin-top:14px;border-top:1px solid #eee;padding-top:10px;' +
                    'max-height:200px;overflow:auto"><div style="font-size:12px;color:#888;margin-bottom:6px">我的歌单</div>';
                list.forEach(function (p2) {
                    html += '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 0">' +
                        '<span style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
                        String(p2.name || '').replace(/</g, '&lt;') + ' <span style="color:#aaa">(' + (p2.trackCount || 0) + ')</span></span>' +
                        '<button data-plid="' + String(p2.id) + '" data-plname="' + String(p2.name || '').replace(/"/g, '&quot;') + '" ' +
                        'style="flex:0 0 auto;padding:2px 10px;border-radius:6px;border:1px solid #c9d8ff;background:#f2f6ff;color:#3b5bdb;cursor:pointer;font-size:12px">导入</button></div>';
                });
                html += '</div>';
                body.insertAdjacentHTML('beforeend', html);
                body.querySelectorAll('button[data-plid]').forEach(function (b2) {
                    b2.addEventListener('click', function () {
                        b2.disabled = true;
                        b2.textContent = '导入中…';
                        var pl = { id: b2.getAttribute('data-plid'), name: b2.getAttribute('data-plname') };
                        slLog('ui', '开始导入歌单', { id: pl.id, name: pl.name });
                        if (typeof window.__slImportPlaylist === 'function') {
                            window.__slImportPlaylist(pl).then(function (r) {
                                b2.textContent = '已导入 +' + ((r && r.added) || 0);
                                slLog('ui', '歌单导入完成', { id: pl.id, added: (r && r.added) || 0 });
                            }).catch(function () { b2.textContent = '失败'; });
                        } else {
                            b2.textContent = '播放器未就绪';
                        }
                    });
                });
            });
        });
    }

    var ncmPolling = false;

    function ncmStartLogin() {
        if (ncmPolling) return;
        var ui = ncmCard();
        ncmReq('POST', 'https://music.163.com/api/login/qrcode/unikey', 'type=1').then(function (r) {
            if (!r || r.status !== 200) { ui.text('获取二维码失败（网络）'); return; }
            var j = null;
            try { j = JSON.parse(r.text); } catch (e) { /* 忽略 */ }
            var key = j && (j.unikey || (j.data && j.data.unikey));
            if (!key) { slLog('ui', '扫码登录：接口没返回 unikey'); ui.text('接口没返回 unikey'); return; }
            slLog('ui', '扫码登录：二维码已生成', { key: String(key).slice(0, 8) + '…' });

            var content = 'https://music.163.com/login?codekey=' + encodeURIComponent(key);
            ui.qr.innerHTML = '<img alt="二维码" style="width:200px;height:200px" ' +
                'src="https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=' + encodeURIComponent(content) + '">';
            ui.text('用网易云 App 扫码');

            ncmPolling = true;
            var tries = 0;
            function poll() {
                if (!document.getElementById('sl-ncm-card')) { ncmPolling = false; return; }
                if (tries++ > 90) { ui.text('二维码已过期，请重新打开'); ncmPolling = false; return; }
                ncmReq('POST', 'https://music.163.com/api/login/qrcode/client/login',
                    'key=' + encodeURIComponent(key) + '&type=1').then(function (res) {
                    var d = null;
                    try { d = JSON.parse(res.text); } catch (e) { /* 忽略 */ }
                    var code = d && d.code;
                    if (code === 803) {
                        /* 优先从浏览器读（响应头里没有 Set-Cookie）；读不到再用响应头兜底 */
                        ncmReadCookieFromBrowser().then(function (ck) {
                            if (!ck) ck = ncmExtractCookie(res.headers);
                            if (ck) {
                                lsSet(NCM_COOKIE_STORE, ck);
                                slLog('ui', '网易云登录成功', { hasCookie: true, from: 'browser' });
                                ui.text('登录成功');
                                setTimeout(ui.close, 1200);
                            } else {
                                slLog('ui', '扫码成功但读不到 Cookie');
                                ui.text('扫码成功，但读不到 Cookie（GM_cookie 权限？）');
                            }
                        });
                        ncmPolling = false;
                        return;
                    }
                    if (code === 802) { slLog('ui', '扫码登录：已扫码待确认'); ui.text('已扫码，请在手机上确认'); }
                    else if (code === 800) { slLog('ui', '扫码登录：二维码已过期'); ui.text('二维码已过期'); ncmPolling = false; return; }
                    setTimeout(poll, 2000);
                });
            }
            setTimeout(poll, 2000);
        });
    }

    /* 帖子关联的题目 ID：优先看正文里的题目链接，其次看 URL。 */
    function aiFindProblemId() {
        function pick(list) {
            for (var i = 0; i < list.length; i++) {
                var m = /\/problem\/([A-Za-z]+\d+)/.exec(list[i].getAttribute('href') || '');
                if (m) return m[1];
            }
            return '';
        }
        try {
            /* ① 帖子右侧「关联题目」那一行（用户截图：.l-card 里 .right > a）
               这是最准确的来源，优先它。 */
            var relBox = document.querySelector('.l-card .right, .l-card .l-flex-info-row');
            if (relBox) {
                var pid1 = pick(relBox.querySelectorAll('a[href*="/problem/"]'));
                if (pid1) return pid1;
            }
            /* ② 全页任意题目链接（正文里提到的） */
            var pid2 = pick(document.querySelectorAll('a[href*="/problem/"]'));
            if (pid2) return pid2;
            /* ③ 当前 URL 本身就在题目页 */
            var m2 = /\/problem\/([A-Za-z]+\d+)/.exec(location.href);
            if (m2) return m2[1];
        } catch (e) { /* 忽略 */ }
        return '';
    }

    /* 调 DeepSeek。返回 Promise<{ok, text, model} | {ok:false, err}> */
    function aiAsk(messages) {
        return new Promise(function (resolve) {
            var key = lsGet(AI_KEY_STORE, '');
            if (!key) { resolve({ ok: false, err: 'nokey' }); return; }
            var body = JSON.stringify({
                model: aiModel(),
                messages: messages,
                stream: false,
                temperature: 0.7
            });
            var settled = false;
            function done(v) {
                if (settled) return;
                settled = true;
                resolve(v);
            }
            function parse(status, text) {
                if (status !== 200) {
                    var msg = '';
                    try { var e = JSON.parse(text); msg = (e.error && e.error.message) || ''; } catch (e2) { /* 忽略 */ }
                    done({ ok: false, err: 'HTTP ' + status + (msg ? '：' + msg : '') });
                    return;
                }
                try {
                    var j = JSON.parse(text);
                    var content = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
                    done({ ok: true, text: content.trim(), model: j.model || aiModel() });
                } catch (e) {
                    done({ ok: false, err: '响应解析失败' });
                }
            }

            /* ① 先走 fetch：api.deepseek.com 允许跨域，不需要 @connect，
                  也能避开「油猴没重新解析 @connect」这类问题。 */
            function viaFetch() {
                if (typeof fetch !== 'function') { viaGM(); return; }
                var t = setTimeout(function () { viaGM(); }, 20000);
                fetch(AI_ENDPOINT, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': 'Bearer ' + key
                    },
                    body: body
                }).then(function (r) {
                    return r.text().then(function (txt) {
                        clearTimeout(t);
                        if (settled) return;
                        parse(r.status, txt);
                    });
                }).catch(function () {
                    clearTimeout(t);
                    if (!settled) viaGM();
                });
            }

            /* ② 回落 GM_xmlhttpRequest（需要 @connect 生效） */
            function viaGM() {
                if (settled) return;
                if (typeof GM_xmlhttpRequest !== 'function') { done({ ok: false, err: '网络请求不可用' }); return; }
                try {
                    GM_xmlhttpRequest({
                        method: 'POST',
                        url: AI_ENDPOINT,
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': 'Bearer ' + key
                        },
                        data: body,
                        timeout: 60000,
                        onload: function (res) { parse(res.status, res.responseText || ''); },
                        onerror: function () { done({ ok: false, err: '网络错误（GM 也被拒）' }); },
                        ontimeout: function () { done({ ok: false, err: '请求超时' }); }
                    });
                } catch (e) {
                    done({ ok: false, err: '请求失败：' + (e && e.message) });
                }
            }

            viaFetch();
        });
    }

    /* 拼最终 md：居中徽标 → 分割线 → 模型/时间 → 分割线 → 正文。 */
    function aiCompose(text, model) {
        var head = '';
        /* 洛谷手册：用 :::align{center} 包裹的内容居中显示（部分元素不支持，
           所以只把徽标包进去，分割线与正文放在外面）。图片本身已带 deepseek 字样。 */
        if (AI_LOGO_URL) {
            head += ':::align{center}\n![' + 'DeepSeek' + '](' + AI_LOGO_URL + ')\n:::\n\n';
        } else {
            head += ':::align{center}\n**DeepSeek**\n:::\n\n';
        }
        head += '---\n\n模型：' + (model || aiModel()) + '\n\n时间：' + aiNow() + '\n\n---\n\n';
        return head + text;
    }

    /* 读当前讨论的上下文（标题 + 正文 + 关联题目链接）。
       ★ 题目本身不抓：DeepSeek 的 API 已支持 web fetch，把 URL 交给模型自己看，
         脚本端少一次请求，也不会因为题面 HTML 结构变化而失效。 */
    function aiContext() {
        var parts = [];
        try {
            var h = document.querySelector('.l-card .header h1, .am-article-title, h1');
            if (h) parts.push('标题：' + h.textContent.trim());
            var body = document.querySelector('.lfe-marked, .am-article-bd, .markdown-body');
            if (body) parts.push('内容：' + body.textContent.trim().slice(0, 3000));
            var title = document.title || '';
            if (parts.length === 0 && title) parts.push('页面标题：' + title);
        } catch (e) { /* 忽略 */ }
        var pid = aiFindProblemId();
        if (pid) {
            parts.push('这道帖子关联了题目 ' + pid + '：https://www.luogu.com.cn/problem/' + pid +
                       '\n（请自己查看原题，理解题意后再写回复；不要整段复述题面。）');
            slLog('ui', 'AI 上下文：附上题目链接', { pid: pid });
        }
        return parts.join('\n');
    }

    /* 写入编辑器：优先 textarea，其次 CodeMirror 的 .cm-content */
    /* 写入编辑器，返回 Promise<boolean>（true = 内容真的进去了）。
       CodeMirror 6 的 contenteditable 是 plaintext-only，execCommand 常被忽略，
       所以以「textContent 里有没有这一段」作为唯一判据。 */
    function aiInsert(text) {
        return new Promise(function (resolve) {
            var ta = document.querySelector('textarea');
            if (ta && !ta.closest('.cm-editor')) {
                try {
                    ta.focus();
                    ta.value = text;
                    ta.dispatchEvent(new Event('input', { bubbles: true }));
                    ta.dispatchEvent(new Event('change', { bubbles: true }));
                    resolve(true);
                    return;
                } catch (e) { /* 继续 */ }
            }
            var cm = document.querySelector('.cm-content');
            if (!cm) { resolve(false); return; }
            var probe = text.slice(0, 12);
            try { cm.focus(); } catch (e) { /* 忽略 */ }
            setTimeout(function () {
                try {
                    var sel = window.getSelection();
                    if (sel) {
                        var range = document.createRange();
                        range.selectNodeContents(cm);
                        sel.removeAllRanges();
                        sel.addRange(range);
                    }
                } catch (e) { /* 忽略 */ }
                /* ① 先试 insertFromPaste（带 dataTransfer）：CodeMirror 的 paste 处理器读这个 */
                try {
                    var dt = new DataTransfer();
                    dt.setData('text/plain', text);
                    cm.dispatchEvent(new InputEvent('beforeinput', {
                        inputType: 'insertFromPaste',
                        data: text,
                        dataTransfer: dt,
                        bubbles: true,
                        cancelable: true
                    }));
                } catch (e) { /* 忽略 */ }
                /* ② 再试 insertText */
                try {
                    cm.dispatchEvent(new InputEvent('beforeinput', {
                        inputType: 'insertText', data: text, bubbles: true, cancelable: true
                    }));
                } catch (e) { /* 忽略 */ }
                setTimeout(function () {
                    if ((cm.textContent || '').indexOf(probe) >= 0) { resolve(true); return; }
                    /* ② execCommand */
                    try { document.execCommand('insertText', false, text); } catch (e) { /* 忽略 */ }
                    setTimeout(function () {
                        resolve((cm.textContent || '').indexOf(probe) >= 0);
                    }, 120);
                }, 120);
            }, 60);
        });
    }

    /* 首次使用：让用户填 key */
    /* 同步复制：navigator.clipboard.writeText 在异步回调（无手势）里常被拒，
       execCommand('copy') 配合临时 textarea 更可靠。 */
    function aiCopy(text) {
        /* ★ 这个方法是在 aiAsk().then() 里调用的 —— 已经脱离用户点击的手势链，
           此时 execCommand('copy') 与 navigator.clipboard 都会被浏览器静默拒绝。
           GM_setClipboard 由油猴直接写系统剪贴板，不挑手势，所以放第一位。 */
        try {
            if (typeof GM_setClipboard === 'function') {
                GM_setClipboard(text, 'text');
                return true;
            }
        } catch (e) { /* 继续尝试 */ }
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text);
                return true;
            }
        } catch (e) { /* 继续尝试 */ }
        try {
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '1');
            ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
            (document.body || document.documentElement).appendChild(ta);
            ta.select();
            ta.setSelectionRange(0, ta.value.length);
            var ok = false;
            try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
            if (ta.parentNode) ta.parentNode.removeChild(ta);
            return ok;
        } catch (e) { return false; }
    }

    function aiAskKey() {
        /* 只检查，不弹窗：没配 Key 时由按钮显示「请设置 Key」（齿轮 → AI Key 里填） */
        return !!lsGet(AI_KEY_STORE, '');
    }


    /* ── 图形验证码：自动取图 → 视觉模型识别 → 回填 ─────────────────────────
       洛谷的验证码要点击输入框才加载。流程：
       1) 找到 placeholder 含「验证码」的输入框，点一下；
       2) 等图片出现，取离它最近的 img/canvas（40~320px 宽）；
       3) 转成 data URL（canvas 画一遍，跨域污染就用 fetch + FileReader 兜底）；
       4) 用多模态格式发给 deepseek-flash；
       5) 把识别结果写回输入框并派发 input 事件。 */
    function aiCaptchaInput() {
        var inputs = document.querySelectorAll('input');
        for (var i = 0; i < inputs.length; i++) {
            var ph = inputs[i].getAttribute('placeholder') || '';
            if (ph.indexOf('验证码') >= 0) return inputs[i];
        }
        return null;
    }

    /* 取输入框附近的验证码图片，返回 { el, rect } */
    function aiCaptchaImage(input) {
        var ir = input.getBoundingClientRect();
        var best = null, bestD = Infinity;
        var nodes = document.querySelectorAll('img, canvas');
        for (var i = 0; i < nodes.length; i++) {
            var n = nodes[i];
            var r = n.getBoundingClientRect();
            if (r.width < 40 || r.height < 16 || r.width > 320) continue;
            var dx = Math.abs(r.left - ir.right);
            var dy = Math.abs((r.top + r.height / 2) - (ir.top + ir.height / 2));
            var d = dx + dy;
            if (d < bestD) { bestD = d; best = n; }
        }
        return best;
    }

    /* img / canvas → data URL */
    function aiNodeToDataUrl(node) {
        return new Promise(function (resolve) {
            try {
                if (node.tagName === 'CANVAS') {
                    try { resolve(node.toDataURL('image/png')); return; } catch (e) { /* 污染 */ }
                    resolve(null); return;
                }
                var cv = document.createElement('canvas');
                cv.width = node.naturalWidth || node.width;
                cv.height = node.naturalHeight || node.height;
                var ctx = cv.getContext('2d');
                ctx.drawImage(node, 0, 0);
                try { resolve(cv.toDataURL('image/png')); return; } catch (e) { /* 跨域污染 */ }
                /* 兜底：fetch 图片再转 base64（同源或允许 CORS 时可用） */
                fetch(node.src, { credentials: 'include' })
                    .then(function (r) { return r.blob(); })
                    .then(function (b) {
                        var fr = new FileReader();
                        fr.onload = function () { resolve(String(fr.result || '')); };
                        fr.onerror = function () { resolve(null); };
                        fr.readAsDataURL(b);
                    })
                    .catch(function () { resolve(null); });
            } catch (e) { resolve(null); }
        });
    }

    function aiCaptcha() {
        var input = aiCaptchaInput();
        if (!input) { window.alert('没找到验证码输入框'); return; }
        /* 1) 点一下，触发验证码加载 */
        try { input.click(); input.focus(); } catch (e) { /* 忽略 */ }
        setTimeout(function () {
            var img = aiCaptchaImage(input);
            if (!img) { window.alert('点了输入框还是没看到验证码图片'); return; }
            aiNodeToDataUrl(img).then(function (dataUrl) {
                if (!dataUrl) { window.alert('验证码图片取不到（可能被跨域保护）'); return; }
                var key = lsGet(AI_KEY_STORE, '');
                if (!key) { window.alert('没配 API Key'); return; }
                var body = JSON.stringify({
                    model: aiModel(),
                    messages: [{
                        role: 'user',
                        content: [
                            { type: 'text', text: '这是一张验证码图片，请只输出图中的字符，不要解释、不要加引号或标点。' },
                            { type: 'image_url', image_url: { url: dataUrl } }
                        ]
                    }],
                    temperature: 0,
                    stream: false
                });
                function apply(text) {
                    var code = String(text || '').replace(/[^0-9A-Za-z]/g, '').slice(0, 12);
                    if (!code) { window.alert('模型没识别出字符'); return; }
                    input.value = code;
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                    try { console.log('[bom] 验证码识别结果:', code); } catch (e) { /* 忽略 */ }
                }
                function onResp(txt) {
                    try {
                        var j = JSON.parse(txt);
                        if (j.error) { window.alert('识别失败：' + (j.error.message || '')); return; }
                        var c = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
                        apply(c);
                    } catch (e) { window.alert('识别响应解析失败'); }
                }
                function viaGM() {
                    if (typeof GM_xmlhttpRequest !== 'function') {
                        window.alert('识别请求失败（网络，且 GM 不可用）');
                        return;
                    }
                    GM_xmlhttpRequest({
                        method: 'POST',
                        url: AI_ENDPOINT,
                        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
                        data: body,
                        timeout: 60000,
                        onload: function (res) { onResp(res.responseText || ''); },
                        onerror: function () { window.alert('识别请求失败（GM 网络错误）'); },
                        ontimeout: function () { window.alert('识别请求超时'); }
                    });
                }
                /* fetch 被 CORS 拦住时会 catch，再走 GM 回退 */
                fetch(AI_ENDPOINT, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
                    body: body
                }).then(function (r) { return r.text(); }).then(function (txt) { onResp(txt); })
                  .catch(function () { viaGM(); });
            });
        }, 600);
    }

    function aiButtonRun(btn) {
        if (!aiAskKey()) {
            btn.textContent = '请设置 Key';
            btn.title = '到「插件设置 → AI Key」里填 DeepSeek API Key';
            setTimeout(function () { btn.textContent = 'AI 生成'; btn.title = 'AI 生成'; }, 3000);
            return;
        }
        var old = btn.textContent;
        btn.disabled = true;
        btn.textContent = '生成中…';
        var ctx = aiContext();
        var messages = [
            {
                role: 'system',
                content: '你是洛谷社区的热心用户。请用简体中文写一条 Markdown 格式的回复，' +
                    '直接给出正文（不要复述要求、不要加签名）。排版用洛谷支持的语法：' +
                    '段落之间空行、代码块用 ``` 包裹并标注语言、行内代码用反引号、' +
                    '列表用 - 或 1.、表格用 | 语法。避免使用原始 HTML 标签。'
            },
            { role: 'user', content: ctx ? ('这是我正在看的讨论：\n' + ctx + '\n\n请针对它写一条回复。') : '请写一条通用的、友好的技术讨论回复。' }
        ];
        aiAsk(messages).then(function (r) {
            btn.disabled = false;
            btn.textContent = old;
            if (!r.ok) {
                var msg = r.err === 'nokey' ? '还没设置 API Key（齿轮 → AI Key）' : ('生成失败：' + r.err);
                btn.textContent = r.err === 'nokey' ? '请设置 Key' : '生成失败';
                btn.title = msg;
                try { console.error('[bom] AI ' + msg); } catch (e) { /* 忽略 */ }
                setTimeout(function () { btn.textContent = old; btn.title = 'AI 生成'; }, 4000);
                if (r.err !== 'nokey') window.alert(msg);
                return;
            }
            var md = aiCompose(r.text, r.model);
            /* ★ 只复制，不注入。
               洛谷的 CodeMirror 6 对外部写入一律拒绝（plaintext-only + 自己的 state），
               试过 execCommand / beforeinput / insertFromPaste / paste 全部无效，
               硬改它的 DOM 还会把编辑器弄崩。所以这里直接走剪贴板，用户按 Ctrl+V。 */
            var copied = aiCopy(md);
            btn.disabled = false;
            btn.title = copied ? '已复制到剪贴板，在编辑器里 Ctrl+V 即可' : '生成完成，但复制失败';
            if (copied) {
                btn.textContent = '已复制，请粘贴';
                setTimeout(function () { btn.textContent = old; btn.title = 'AI 生成'; }, 3000);
            } else {
                btn.textContent = '复制失败';
                try { window.__slAiLast = md; } catch (e) { /* 忽略 */ }
                setTimeout(function () { btn.textContent = old; btn.title = 'AI 生成'; }, 4000);
            }
        });
    }

    /* 在「发表」按钮左边注入「AI 生成」 */
    function aiEnsureButton() {
        try {
            /* 找「发表」时挑**面积最小的那个**：它才是真正显示的按钮，
               外层容器（宽矩形）会把 AI 按钮挤到离「发表」很远的地方。 */
            var nodes = document.querySelectorAll('button, a, div[role="button"]');
            var best = null, bestArea = Infinity;
            for (var k = 0; k < nodes.length; k++) {
                var cand = nodes[k];
                var t = (cand.textContent || '').trim();
                if (t !== '发表' && t !== '发布' && t !== '提交') continue;
                var rr = cand.getBoundingClientRect();
                if (!rr.width || !rr.height) continue;      /* 隐藏的不算 */
                var area = rr.width * rr.height;
                if (area < bestArea) { bestArea = area; best = cand; }
            }
            if (!best) return;
            for (var i = 0; i < nodes.length; i++) {
                var b = nodes[i];
                if (b !== best) continue;
                if (b.__slAiHost) continue;
                if (b.closest('[data-sl-ai-btn]')) continue;
                b.__slAiHost = true;
                var btn = document.createElement('button');
                btn.type = 'button';
                btn.setAttribute('data-sl-ai-btn', '1');
                btn.textContent = 'AI 生成';
                btn.className = b.className || '';
                btn.style.cssText = (b.getAttribute('style') || '') +
                    ';margin-right:8px;background:#4D6BFE;border-color:#4D6BFE;color:#fff';
                btn.addEventListener('click', function (e) {
                    e.preventDefault();
                    e.stopPropagation();
                    aiButtonRun(btn);
                });

                /* 验证码助手：点它就去识别并回填 */
                var captchaBtn = document.createElement('button');
                captchaBtn.type = 'button';
                captchaBtn.setAttribute('data-sl-ai-captcha', '1');
                captchaBtn.textContent = '识别验证码';
                captchaBtn.className = btn.className || '';
                captchaBtn.style.cssText = 'margin-right:8px;flex:0 0 auto;font-size:12px';
                captchaBtn.addEventListener('click', function (e) {
                    e.preventDefault();
                    e.stopPropagation();
                    aiCaptcha();
                });
                /* ★ 绝对不能把「发表」挪出原容器（包 wrap 会触发 Vue 的 patch 冲突，
                   整个编辑器组件会被卸载，用户就「编辑器不见了」）。
                   所以只插按钮，再用 margin-left:auto 把它推到右侧、紧贴发表。 */
                if (b.parentNode) {
                    btn.style.marginLeft = 'auto';
                    btn.style.marginRight = '8px';
                    btn.style.flex = '0 0 auto';
                    /* 顺序：识别验证码 → AI 生成 → 发表 */
                    b.parentNode.insertBefore(btn, b);
                    if (b.parentNode) b.parentNode.insertBefore(captchaBtn, btn);
                }
                return;
            }
        } catch (e) { /* 忽略 */ }
    }

    /* ======================================================================
       音乐播放器
       ----------------------------------------------------------------------
       PLAYER_HTML / PLAYER_CSS / PLAYER_JS 由 evidence/脚本与语料/build_player_bundle.mjs
       从 evidence/播放器/player.html 自动生成 —— 改播放器请改那个 HTML，然后重跑脚本。

       注入时守的几条（都是踩过的坑）：
         · 只在桌面宽度（≥ 900px）挂，窄屏直接不注入，免得挡内容
         · 等 DOMContentLoaded + 300ms 才挂，不挤首屏
         · 播放器的 CSS 变量全部改名为 --bpl-*，避免覆盖洛谷主题的 --lg-*
         · 播放器自己只有一层玻璃；弹窗故意不用 backdrop-filter（面积大）
         · 折射只给展开态，收起态的 44px 胶囊不给（面积小，弯折看不出来）
       ====================================================================== */
    /* ==PLAYER-BUNDLE-BEGIN== */
    /* 由 build_player_bundle.mjs 从 evidence/播放器/player.html 自动生成，不要手改 */
    var PLAYER_HTML = "@@BUNDLE:PLAYER_HTML@@";
    var PLAYER_CSS = "@@BUNDLE:PLAYER_CSS@@";
var PLAYER_JS = "@@BUNDLE:PLAYER_JS@@";
    /* ==PLAYER-BUNDLE-END== */



































































































    

    function mountPlayer() {
        if (!PLAYER_HTML || !PLAYER_JS) return;
        if (document.getElementById('bom-player')) return;
        /* ★ 只在主站注入（用户要求）。网校 class.luogu.com.cn 上不挂播放器。
           这里限制的只是**播放器**；样式美化仍然覆盖主站 + 网校两个域名。 */
        if (location.hostname !== 'www.luogu.com.cn') return;
        if (window.innerWidth < 900) return;              // 窄屏不挂

        /* 样式：只注入一次 */
        if (!document.getElementById(STYLE_ID + '-player')) {
            var st = document.createElement('style');
            st.id = STYLE_ID + '-player';
            st.textContent = PLAYER_CSS;
            (document.head || document.documentElement).appendChild(st);
        }

        /* DOM：先塞进一个宿主节点，再执行播放器脚本 */
        var host = document.createElement('div');
        host.id = 'bom-player-host';
        host.innerHTML = PLAYER_HTML;
        (document.body || document.documentElement).appendChild(host);

        /* GM 桥接已经在 IIFE 最前面做完了（见 window.__bomGM），这里不用重复。 */

        try {
            /* 播放器脚本是 IIFE，直接执行即可；它自己找 #bom-player */
            var fn = new Function(PLAYER_JS);
            fn();
        } catch (e) {
            try { if (window.__slDebug) console.warn('[bom] 播放器挂载失败', e); } catch (e2) {}
        }
    }

    function whenRoot(fn) {
        if (document.documentElement) { root = document.documentElement; fn(); return; }
        var mo = new MutationObserver(function () {
            if (document.documentElement) {
                mo.disconnect();
                root = document.documentElement;   // ★ 关键：这里必须写回 root，否则后面 applyMode 拿不到元素
                fn();
            }
        });
        mo.observe(document, { childList: true, subtree: true });
    }

    whenRoot(function () {
        applyMode(getMode());
        // ★ 保险：SPA 可能重建 <html> 的属性、或首屏时序异常时漏写，这里再落一次（幂等）。
        var reapply = function () { applyMode(getMode()); };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', reapply, { once: true });
        else reapply();
        // 有些环境（测试用的假 DOM / 极简浏览器）没有 window.addEventListener，保护一下
        try { window.addEventListener('load', reapply, { once: true }); } catch (e) { /* 忽略 */ }

        // 主题编辑器微调（只在 /theme/ 路径下生效：隐藏「卡片毛玻璃」、把「中景图片」改成「背景图」）
        tweakThemeEditor();
        if (isMain) setInterval(tweakThemeEditor, 500);   // 有 /theme/ 路径守卫，其它页面是空操作

        // 文章广场 / 个人主页文章列表：深色下把标题的内联黑字换掉（低频，列表是 SPA 渲染的）
        fixDarkArticleText();
        if (isMain) setInterval(fixDarkArticleText, 800);

        // 背景图：样式没写死时抓洛谷主题图（SPA 换页与换主题都会重设，低频纠偏）
        // 首屏先跑一次，之后低频轮询：换页时靠 href 变化作废缓存，换主题时下一次轮询（或用户刷新）就会读到新值。
        // ★ 这里**不要**再挂「全站 style/class 变化」的 MutationObserver —— 那会让全站每个元素的
        //   样式变化都触发一次 getComputedStyle（强制样式重算），SPA 上几乎每帧触发，
        //   用户实测「刚换回来了，延迟巨大」。当时为了修「替换慢一步」加的，代价远大于收益。
        syncThemeBackground();
        watchThemePage();
        setInterval(syncThemeBackground, 1000);

        /* 边缘折射：首屏挂一次（不弹进度，避免打扰首屏），之后新增节点静默补。 */
        if (isMain) {
            setTimeout(function () {
                try {
                } catch (e) { /* 忽略 */ }
            }, 600);
        }

        /* 音乐播放器：DOMContentLoaded 之后 300ms 挂，错开首屏；
           窄屏由 mountPlayer 自己跳过。 */
        /* 路由变化通知播放器（换页时取消「等点击续播」的待命状态）。
           ★ 播放器跑在页面上下文（new Function），必须用 unsafeWindow 派发，
             否则它收不到（沙箱里的 window 是副本）。 */
        try {
            var routeLastHref = location.href;
            var routeTick = function () {
                if (location.href === routeLastHref) return;
                routeLastHref = location.href;
                try {
                    var w = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;
                    w.dispatchEvent(new w.CustomEvent('bom-route-change'));
                } catch (e) { /* 忽略 */ }
            };
            window.addEventListener('popstate', routeTick);
            try {
                var _push = history.pushState;
                var _replace = history.replaceState;
                history.pushState = function () {
                    var r = _push.apply(this, arguments);
                    try { routeTick(); } catch (e) { /* 忽略 */ }
                    return r;
                };
                history.replaceState = function () {
                    var r = _replace.apply(this, arguments);
                    try { routeTick(); } catch (e) { /* 忽略 */ }
                    return r;
                };
            } catch (e) { /* 忽略 */ }
            setInterval(routeTick, 500);
        } catch (e) { /* 忽略 */ }

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', function () {
                setTimeout(mountPlayer, 300);
            }, { once: true });
        } else {
            setTimeout(mountPlayer, 300);
        }

        // 主题编辑器：那一页是 Vue 现插节点，只监听属性会慢一拍（用户：「还会显示一瞬间」），
        // 所以在这里另挂一个**含 childList** 的观察器，并做 80ms 节流；只在 /theme/ 路径下才挂。
        try {
            if (isMain && /\/theme(\/|$)/.test(location.pathname) && window.MutationObserver) {
                var tePending = false;
                var teObserver = new MutationObserver(function () {
                    if (tePending) return;
                    tePending = true;
                    setTimeout(function () { tePending = false; tweakThemeEditor(); }, 80);
                });
                teObserver.observe(document.documentElement, { childList: true, subtree: true });
            }
        } catch (e) { /* 忽略 */ }

        // 主站个人主页：图表浮窗改成指针驱动定位（详见 六·二）
        if (isMain) fixEloTooltip();


        // 网校：剥内联主题色（SPA 重建节点，低频纠偏）
        if (isSchool) { stripInlineTheme(); setInterval(stripInlineTheme, 1000); }


        // 切换按钮：主站与网校都要（网校挂在侧边栏"学习"下面）
        if (CONFIG.showToggle && (isMain || isSchool)) {
            if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ensureButton, { once: true });
            else ensureButton();
            setInterval(ensureButton, 1000);       // SPA 会重建导航，低频纠偏
        }

        /* 插件设置按钮（替代洛谷自带的外观按钮）：插在配色按钮右边，同样低频纠偏。
           只在主站；由 showSettings 单独控制，不受 showToggle 影响。 */
        if (isMain && CONFIG.showSettings) {
            bindSettingsDelegate();
            ensureSettingsButton();
            setInterval(ensureSettingsButton, 1000);
        }

        /* AI 回复按钮：讨论/回复编辑器出现时注入到「发表」左边 */
        if (isMain) {
            try {
                aiEnsureButton();
                setInterval(aiEnsureButton, 1000);
            } catch (e) { /* 忽略 */ }
        }

        // 对比度守卫只跑主站：它会按计算值改内联色，网校那套 DOM 没做过验证，不介入。
        if (!isMain) return;

        resetGuardMarks();                         // 先撤掉旧版本写过的内联色（含误改的彩底标签）
        scheduleGuard(120);                        // 首屏尽早跑一次，别让文字晚一步才变亮

        var mo = new MutationObserver(function () { scheduleGuard(); });
        if (document.body) mo.observe(document.body, { childList: true, subtree: true });
        else document.addEventListener('DOMContentLoaded', function () {
            mo.observe(document.body, { childList: true, subtree: true });
        }, { once: true });

        try {
            window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () { scheduleGuard(120); });
        } catch (e) { /* 老浏览器忽略 */ }
    });

    // 排查用：控制台执行 __slDebug()
    window.__slDebug = function () {
        return {
            mode: getMode(),
            attr: root && root.getAttribute('data-sl-theme'),
            isDark: isDarkNow(),
            switchDurationMs: switchDurationMs(),
            fixedCount: document.querySelectorAll('[data-sl-fixed]').length
        };
    };
})();
