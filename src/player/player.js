
/* ===========================================================================
   播放器逻辑
   ---------------------------------------------------------------------------
   整段被 new Function(PLAYER_JS) 执行，跑在**页面上下文**（脱离篡改猴沙箱），
   所以拿不到宿主闭包里的任何变量，需要的 GM 能力从 window.__bomGM 取；
   对外暴露 window.__bomPlayer（playById / pause / state 是留给排障的入口）。

   关键取舍：
     · 音频元素**延迟创建**（避开自动播放策略，也避免页面加载时去请求文件）
     · 进度更新走 timeupdate（约 4Hz），不跑 rAF —— 不需要 60fps
     · 进度条只改 CSS 变量 --pl-progress，由 transform: scaleX 消费
     · 拖拽用 translate3d，松手吸附到最近的左右边
   =========================================================================== */
(function () {
        /* 多标签页独占播放：谁刚开始播就广播一次，其他页面收到后让步暂停（最后点的赢）。 */
        var BOM_BC = (typeof BroadcastChannel === 'function') ? new BroadcastChannel('bom-player') : null;
        var BOM_TAB = Math.random().toString(36).slice(2);
        var BOM_CLAIM = 0;
        var BOM_LAST_SYNC = 0;
        var BOM_AUTO_SYNCED = false;   /* 本次会话是否已经自动接过别人的曲目 */
        /* 别的页面最后一次播到哪里（用于抢播时对齐进度） */
        var BOM_REMOTE = null;
        function broadcastProgress() {
            if (!BOM_BC || !isPlaying) return;
            var now = Date.now();
            if (now - BOM_LAST_SYNC < 2000) return;
            BOM_LAST_SYNC = now;
            try {
                var sid = (playlist[index] && playlist[index].id) || '';
                BOM_BC.postMessage({ t: 'sync', id: BOM_TAB, songId: sid, cur: audio ? audio.currentTime : 0, at: now });
            } catch (e) { /* 忽略 */ }
        }
        function claimPlayback() {
            BOM_CLAIM = Date.now();
            try { if (BOM_BC) BOM_BC.postMessage({ t: 'claim', id: BOM_TAB, at: BOM_CLAIM }); } catch (e) { /* 忽略 */ }
        }
        if (BOM_BC) {
            try {
                BOM_BC.onmessage = function (e) {
                    var m = e.data;
                    if (!m || m.id === BOM_TAB) return;
                    if (m.t === 'sync') {
                        BOM_REMOTE = { songId: m.songId, cur: m.cur, at: m.at };
                        /* 自动跨页接续：本页还没开播时，直接切到对方那首并接上进度。
                           只做一次（BOM_AUTO_SYNCED），避免之后每次广播都被拽回去。 */
                        if (!wantPlay && !isPlaying && !BOM_AUTO_SYNCED && m.songId) {
                            BOM_AUTO_SYNCED = true;
                            setTimeout(function () {
                                try {
                                    if (wantPlay || isPlaying) return;
                                    var ai = -1;
                                    for (var aj = 0; aj < playlist.length; aj++) {
                                        if (playlist[aj] && playlist[aj].id === m.songId) { ai = aj; break; }
                                    }
                                    if (ai < 0) return;
                                    log('media', '自动接续其他页面的曲目', { index: ai, t: Math.round(m.cur) });
                                    pendingSeek = m.cur;
                                    loadTrack(ai, true);
                                } catch (e) { /* 忽略 */ }
                            }, 400);
                        }
                        return;
                    }
                    if (m.t === 'ping') {
                        /* 有新页面在问：跳过节流立刻回报，别让它等 2 秒 */
                        if (isPlaying) { BOM_LAST_SYNC = 0; broadcastProgress(); }
                        return;
                    }
                    if (m.t !== 'claim') return;
                    /* 意图在播、或真的在播，都要让（加载中的也要让，否则加载完会双播） */
                    if (!wantPlay && !isPlaying) return;
                    if (m.at <= BOM_CLAIM) return;      /* 我这一脚更晚，不让 */
                    wantPlay = false;                   /* 清掉意图：否则 loadedmetadata 会把歌又播起来 */
                    try { if (audio) audio.pause(); } catch (err) { /* 忽略 */ }
                    try { log('media', '其他标签页开始播放，本页已暂停', {}); } catch (err) { /* 忽略 */ }
                };
            } catch (e) { /* 忽略 */ }
        }

    'use strict';

    /* ---------- 元素 ---------- */
    var root = document.getElementById('bom-player');
    var capsule = document.getElementById('pl-capsule');
    var panel = document.getElementById('pl-panel');
    var coverCapsule = document.getElementById('pl-cover-capsule');
    var coverPanel = document.getElementById('pl-cover-panel');
    var glyph = document.getElementById('pl-glyph');
    var btnPlay = document.getElementById('pl-play');
    var btnPrev = document.getElementById('pl-prev');
    var btnNext = document.getElementById('pl-next');
    /* 收藏键已删除（用户：「星星没有用」）；选文件改用封面点击 / 拖入窗口 */
    var btnBack = document.getElementById('pl-back');
    var btnFwd = document.getElementById('pl-fwd');
    var fileInput = document.getElementById('pl-file');
    var elTitle = document.getElementById('pl-title');
    var elSub = document.getElementById('pl-sub');
    var elCur = document.getElementById('pl-cur');
    var elDur = document.getElementById('pl-dur');
    var track = document.getElementById('pl-track');
    var dropHint = document.getElementById('pl-drop');
    var demoList = document.getElementById('pl-demo-list');

    /* 音乐库相关 */
    var libMask = document.getElementById('lib-mask');
    var libListView = document.getElementById('lib-list-view');
    var libEditView = document.getElementById('lib-edit-view');
    var libItems = document.getElementById('lib-items');
    var libCount = document.getElementById('lib-count');
    var libEmpty = document.getElementById('lib-empty');
    var libUrlInput = document.getElementById('lib-url-input');
    var libImportHint = document.getElementById('lib-import-hint');

    /* ── 网易云登录（入口在库面板底栏，实现在主脚本里） ───────────────── */
    function ncmIsLogged() {
        /* 直接读 localStorage：主脚本与播放器的 window 未必是同一个，
           window.__slNcmCookie 在这边经常取不到（表现就是文案永远是「登录」）。 */
        try {
            if (localStorage.getItem('sl-ncm-cookie')) return true;
        } catch (e) { /* 忽略 */ }
        try {
            if (typeof window.__slNcmCookie === 'function') return !!window.__slNcmCookie();
        } catch (e2) { /* 忽略 */ }
        return false;
    }

    function ncmMountLoginButton() {
        /* 已存在就只更新文案：登录状态可能在别处变了（扫码完成、退出登录），
           原来只在点完按钮 3 秒后刷一次，用户看到的一直是旧文案。 */
        var exist = document.getElementById('lib-ncmlogin');
        if (exist) {
            exist.textContent = ncmIsLogged() ? '网易云：已登录' : '网易云：登录';
            return;
        }
        var bar = document.querySelector('.lib-foot');
        if (!bar) return;
        var btn = document.createElement('button');
        btn.id = 'lib-ncmlogin';
        btn.type = 'button';
        btn.className = 'lib-btn';
        btn.textContent = ncmIsLogged() ? '网易云：已登录' : '网易云：登录';
        btn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            try {
                if (ncmIsLogged()) {
                    if (typeof window.__slNcmAccount === 'function') window.__slNcmAccount();
                } else {
                    if (typeof window.__slNcmLogin === 'function') window.__slNcmLogin();
                }
            } catch (err) {
                log('ui', '网易云按钮异常', { msg: String(err && err.message || err) });
            }
            setTimeout(function () {
                btn.textContent = ncmIsLogged() ? '网易云：已登录' : '网易云：登录';
            }, 3000);
        });
        bar.appendChild(btn);


    }
    var libSeg = document.getElementById('lib-seg');
    var importKind = 'song';   // 'song' | 'playlist'
    var libFileInput = document.getElementById('lib-file-input');
    var libLrcInput = document.getElementById('lib-lrc-input');
    var libReplaceInput = document.getElementById('lib-replace-input');
    var fTitle = document.getElementById('lib-f-title');
    var fArtist = document.getElementById('lib-f-artist');
    var fLrc = document.getElementById('lib-f-lrc');
    var fSrcName = document.getElementById('lib-f-srcname');
    var fReplace = document.getElementById('lib-f-replace');
    var fToUrl = document.getElementById('lib-f-tourl');
    var fUrlRow = document.getElementById('lib-f-urlrow');
    var fUrl = document.getElementById('lib-f-url');
    /* 封面编辑 */
    var fCoverPrev = document.getElementById('lib-f-coverprev');
    var fCoverRow = document.getElementById('lib-f-coverrow');
    var fCoverInput = document.getElementById('lib-f-coverinput');
    var fCoverHint = document.getElementById('lib-f-coverhint');
    var libCoverInput = document.getElementById('lib-cover-input');
    var elSubtitle = document.getElementById('pl-subtitle');
    var btnSettings = document.getElementById('pl-settings');
    var btnMode = document.getElementById('pl-mode');
    var editing = null;   // { id, newBlob, newName } —— 编辑态暂存

    var ICON_PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
    var ICON_PAUSE = '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zm6 0h4v14h-4z"/></svg>';

    /* ---------- 状态 ---------- */
    var playlist = [];       // [{name, url, objectUrl}]
    var index = 0;
    var audio = null;        // 唯一的 <audio>，由 ensureAudio() 建一次，之后只换 src
    var open = false;
    /* 拖拽状态放在 dragInfo 里（见下面的拖拽块），这里不再需要全局 dragging/dragMoved */

    /* ---------- 真实频谱（Web Audio AnalyserNode）----------
       要点与坑：
         · createMediaElementSource 对同一个 <audio> 只能调用一次，重复会抛错 ⇒ 缓存实例
         · 必须 connect 到 destination，否则音频改道到这里之后就【没声音了】
         · 跨域音频拿不到频谱（数据全 0）⇒ 检测到全 0 就退回 CSS 假动画
         · AudioContext 在新版 Chrome 里可能初始为 suspended ⇒ 播放时 resume 一次
         · 只改三根柱子的 transform: scaleY，不碰 canvas、不碰 layout
         · 30fps 更新（每 33ms 一次）视觉上足够，省一半回调 */
    var actx = null, analyser = null, freqData = null, waveBars = [];
    var mediaSource = null;   // 唯一的 audio 接入 context 的那个 source（只建一次）
    var waveRaf = 0, waveLast = 0, waveZeroCount = 0;
    var WAVE_BANDS = [[0, 4], [5, 12], [13, 31]];   // fftSize=64 ⇒ 32 个 bin

    /* analyser 由 attachAnalyserOnce() 在用户手势里接一次，之后永久有效。
       接不上（AudioContext 起不来）就一直是裸播，波形退回 CSS 动画。 */

    function startWave() {
        waveBars = [].slice.call(document.querySelectorAll('.pl-wave i'));
        if (!waveBars.length) return;
        if (!analyser) {
            document.getElementById('pl-wave').classList.add('is-fallback');
            return;
        }
        document.getElementById('pl-wave').classList.remove('is-fallback');
        if (actx && actx.state === 'suspended') {
            var r = actx.resume();
            if (r && r.catch) r.catch(function () {});
        }
        if (waveRaf) return;
        waveLast = 0;
        waveZeroCount = 0;
        waveRaf = requestAnimationFrame(tickWave);
    }

    function stopWave() {
        if (waveRaf) { cancelAnimationFrame(waveRaf); waveRaf = 0; }
        waveBars.forEach(function (b) { b.style.transform = 'scaleY(.16)'; });
    }

    function tickWave(now) {
        waveRaf = requestAnimationFrame(tickWave);
        if (now - waveLast < 33) return;      // 30fps 足够
        waveLast = now;
        if (!analyser || !freqData) return;
        analyser.getByteFrequencyData(freqData);
        var allZero = true, i, k;
        for (i = 0; i < freqData.length; i++) { if (freqData[i] > 2) { allZero = false; break; } }
        if (allZero) {
            // 连续 30 帧全 0（约 1 秒）⇒ 判定拿不到频谱（多半是跨域），退回假动画
            if (++waveZeroCount > 30) {
                cancelAnimationFrame(waveRaf); waveRaf = 0;
                document.getElementById('pl-wave').classList.add('is-fallback');
            }
            return;
        }
        waveZeroCount = 0;
        for (k = 0; k < WAVE_BANDS.length && k < waveBars.length; k++) {
            var from = WAVE_BANDS[k][0], to = Math.min(WAVE_BANDS[k][1], freqData.length - 1);
            var sum = 0, cnt = 0;
            for (i = from; i <= to; i++) { sum += freqData[i]; cnt++; }
            var v = cnt ? sum / cnt / 255 : 0;
            // 压一下动态范围，低音量也看得见跳动；最低留 0.16 免得完全消失
            v = Math.pow(v, 0.72);
            var h = 0.16 + v * 0.84;
            waveBars[k].style.transform = 'scaleY(' + h.toFixed(3) + ')';
        }
    }

    /* =======================================================================
       音乐库
       -----------------------------------------------------------------------
       存储分工（关键取舍）：
         · 音频本体 → IndexedDB。localStorage 装不下（配额 5MB，一首歌就几 MB）
         · 元数据（歌名 / 作者 / 直链 / 字幕 / 时长）→ localStorage，小且要同步读
         · 直链**不下载**，播放时现取（省空间，但跨域时拿不到频谱 ⇒ 波形退回假动画）

       播放列表 playlist 是库的镜像：现有 loadTrack / next / prev 直接复用。
       ======================================================================= */
    /* =======================================================================
       数据层：歌曲 + 歌单
       -----------------------------------------------------------------------
       存储结构（bomPlayer.lib.v2）：
         { songs: [...], playlists: [...] }
         song     : { id, title, artist, album, cover, platform, platformId,
                      srcType, url, fileName, lrc, duration, playlistId }
         playlist : { id, name, cover, platform, platformId, mode, songIds }
         mode     : 'order' 顺序 | 'shuffle' 随机 | 'repeat-all' 列表循环 | 'repeat-one' 单曲
       旧的 bomPlayer.lib.v1 是纯歌曲数组，启动时自动迁移。
       ======================================================================= */
    var DB_NAME = 'bom-player';
    var DB_VER = 1;
    var DB_STORE = 'audio';
    var LIB_KEY = 'bomPlayer.lib.v2';
    var LIB_KEY_OLD = 'bomPlayer.lib.v1';
    var lib = [];             // 歌曲
    var pls = [];             // 歌单
    var queue = [];           // 当前播放队列（歌曲对象数组）—— 就是"正在播的那个歌单/全部"
    var curPlaylistId = '';   // 当前队列来自哪个歌单（'' = 全部散装）
    var dbPromise = null;

    /* ---------- blob URL 池 ----------
       ★ 这里曾经是个真 bug：切歌时无条件 `URL.revokeObjectURL(curObjectUrl)`，
         而 curObjectUrl 正是**刚切走那首**的地址，可它的 t.__objUrl 还指着这个
         已经作废的 URL。切回上一首时 `go(t.__objUrl)` 拿到死链接 ⇒ 元素 error 4
         （用户反馈的「一上一首就炸」）。
       现在改成池管理：切歌不释放，最多留 8 个；超出时淘汰最旧的、并清掉那首歌的
       __objUrl，保证任何被引用的 URL 都还活着。 */
    var objUrlPool = [];
    var OBJ_URL_MAX = 8;

    function releaseObjUrl(song) {
        if (!song || !song.__objUrl) return;
        try { URL.revokeObjectURL(song.__objUrl); } catch (e) { /* 忽略 */ }
        song.__objUrl = null;
        var at = objUrlPool.indexOf(song);
        if (at >= 0) objUrlPool.splice(at, 1);
    }

    function adoptObjUrl(song, blob) {
        releaseObjUrl(song);
        var url = URL.createObjectURL(blob);
        song.__objUrl = url;
        objUrlPool.push(song);
        while (objUrlPool.length > OBJ_URL_MAX) {
            var old = objUrlPool.shift();
            if (old && old !== song && old.__objUrl) {
                try { URL.revokeObjectURL(old.__objUrl); } catch (e) { /* 忽略 */ }
                old.__objUrl = null;
            }
        }
        return url;
    }

    var MODES = [
        { key: 'order', name: '顺序', icon: '↕' },
        { key: 'shuffle', name: '随机', icon: '⇄' },
        { key: 'repeat-all', name: '列表循环', icon: '↻' },
        { key: 'repeat-one', name: '单曲循环', icon: '𝟙' }
    ];
    function modeInfo(key) {
        for (var i = 0; i < MODES.length; i++) if (MODES[i].key === key) return MODES[i];
        return MODES[0];
    }

    function dbOpen() {
        if (dbPromise) return dbPromise;
        var t0 = Date.now();
        dbPromise = new Promise(function (resolve) {
            if (!window.indexedDB) { resolve(null); return; }
            var req = indexedDB.open(DB_NAME, DB_VER);
            req.onupgradeneeded = function () {
                var d = req.result;
                if (!d.objectStoreNames.contains(DB_STORE)) d.createObjectStore(DB_STORE);
            };
            req.onsuccess = function () {
                /* 库里存了几百 MB 音频时，首次 open 要检查元数据，可能要好几秒。
                   记下来，下次看日志就知道「续播慢」是不是卡在这一下。 */
                log('media', '音频库已打开', {
                    kb: Math.round((Date.now() - t0)), entries: -1
                });
                resolve(req.result);
            };
            req.onerror = function () { resolve(null); };
        });
        return dbPromise;
    }
    function dbPut(id, blob) {
        return dbOpen().then(function (db) {
            if (!db) { log('error', '音频库打不开，缓存写入失败', {}); return false; }
            return new Promise(function (resolve) {
                var tx;
                try {
                    tx = db.transaction(DB_STORE, 'readwrite');
                    tx.objectStore(DB_STORE).put(blob, id);
                } catch (e) {
                    /* db.transaction 可能**同步**抛（例如句柄被别的标签页的版本升级作废：
                       InvalidStateError）。不接住的话这个 Promise 永远不 settle，
                       调用方就一直挂在 Promise.all 上 —— 一首都不会入库、也没有任何提示。 */
                    log('error', '音频库事务打不开', {
                        err: String((e && e.name) || e), id: String(id).slice(0, 20)
                    });
                    resolve(false);
                    return;
                }
                tx.oncomplete = function () { resolve(true); };
                tx.onabort = function () { resolve(false); };
                tx.onerror = function (ev) {
                    var errName = '';
                    try { errName = (ev && ev.target && ev.target.error && ev.target.error.name) || ''; } catch (e) { /* 忽略 */ }
                    log('error', '缓存写入失败', { err: errName, id: String(id).slice(0, 20) });
                    resolve(false);
                };
            });
        });
    }
    function dbGet(id) {
        return dbOpen().then(function (db) {
            if (!db) return null;
            return new Promise(function (resolve) {
                var tx = db.transaction(DB_STORE, 'readonly');
                var r = tx.objectStore(DB_STORE).get(id);
                r.onsuccess = function () { resolve(r.result || null); };
                r.onerror = function () { resolve(null); };
            });
        });
    }
    function dbDel(id) {
        return dbOpen().then(function (db) {
            if (!db) return;
            return new Promise(function (resolve) {
                var tx = db.transaction(DB_STORE, 'readwrite');
                tx.objectStore(DB_STORE).delete(id);
                tx.oncomplete = function () { resolve(true); };
                tx.onerror = function () { resolve(false); };
            });
        });
    }

    /* 给「可能永远不 settle」的异步加一个上限：到点就当成失败。
       为什么需要：dbGet → dbOpen 在别的标签页占着旧版本库时会 onblocked，
       open 请求既不 success 也不 error，Promise 永远挂着 —— 播放器就停在
       「换用已下载的音频…」不动（用户：「咋又卡了」）。 */
    function withTimeout(p, ms, tag) {
        return new Promise(function (resolve) {
            var done = false;
            var timer = setTimeout(function () {
                if (done) return;
                done = true;
                try { log('media', '等待超时', { tag: tag, ms: ms }); } catch (e) { /* 忽略 */ }
                resolve(null);
            }, ms);
            p.then(function (v) {
                if (done) return;
                done = true;
                clearTimeout(timer);
                resolve(v);
            }, function () {
                if (done) return;
                done = true;
                clearTimeout(timer);
                resolve(null);
            });
        });
    }

    function uid() {
        return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    }

    /* =======================================================================
       音频元数据
       -----------------------------------------------------------------------
       分两层，因为浏览器里有个硬限制：

       ① **读文件自带的 ID3v2 标签** —— 一定能用（本地文件同源、不联网）
          MP3 的 TIT2(标题) / TPE1(艺术家) / TALB(专辑) / APIC(封面图)
          实测：网易云/B站/QQ 音乐的接口 Node 直连都返回 200 而且数据齐全，
          **但全都不发 Access-Control-Allow-Origin** ⇒ 浏览器里 fetch 必被拦。
          所以「从平台 API 拉信息」在独立 HTML 里做不到；
          注入洛谷后可以用篡改猴的 GM_xmlhttpRequest 绕过，见下面 fetchPlatformMeta。

       ② **识别直链的平台与 ID** —— 纯字符串规则，把 platform + platformId
          存进库。现在只用来显示标记；等注入洛谷后拿它去调 API 就能补全信息。
       ======================================================================= */

    /* ---------- 平台识别 ---------- */
    var PLATFORMS = [
        {
            key: 'netease', name: '网易云',
            match: /music\.163\.com|163cn\.tv/i,
            id: function (u) {
                var m = /[?&]id=(\d+)/.exec(u) || /\/song\/(\d+)/.exec(u) || /\/song\/media\/outer\/url\?id=(\d+)/.exec(u);
                return m ? m[1] : '';
            }
        }
    ];

    /* 只支持「能稳定拿到音频」的平台：目前只有网易云。
       —— QQ 音乐的 vkey 实测 purl 为空（result 104003，要登录态）；
       —— 酷狗单曲能拿地址但接口不稳、歌单还要登录态（songlist/gcid_… 未登录直接 302 回首页）；
       —— 酷我 / B站 没有可用的取音频接口。
       这些平台粘贴进来会明确提示「暂不支持」，不会建成永远播不了的条目。 */
    var UNSUPPORTED_PLATFORMS =
        /y\.qq\.com|i\.y\.qq\.com|c\.y\.qq\.com|kugou\.com|kuwo\.cn|bilibili\.com|b23\.tv/i;

    function detectPlatform(u) {
        for (var i = 0; i < PLATFORMS.length; i++) {
            if (PLATFORMS[i].match.test(u)) {
                return { key: PLATFORMS[i].key, name: PLATFORMS[i].name, id: PLATFORMS[i].id(u) };
            }
        }
        return null;
    }

    /* 平台徽标：直接用各站官方 favicon。洛谷 CSP 里 img-src 是 `*`，
       所以这些外链图片能正常加载（实测都是 200 + image/x-icon）。 */
    var PLATFORM_ICONS = {
        netease: 'https://s1.music.126.net/style/favicon.ico'
    };

    /* 平台 key → 显示名（列表里要显式标出每首歌的来源） */
    function platformName(key) {
        for (var i = 0; i < PLATFORMS.length; i++) {
            if (PLATFORMS[i].key === key) return PLATFORMS[i].name;
        }
        return key || '未知来源';
    }

    /* 普通直链的来源就是它的域名 */
    function hostOf(u) {
        if (!u) return '';
        try { return ' · ' + new URL(u).hostname; } catch (e) { return ''; }
    }

    /* ---------- ID3v2 解析（MP3）----------
       支持 2.3 / 2.4：2.3 的 frame size 是普通整数，2.4 是 synchsafe，要分开处理。
       文本编码按首字节判断（0=Latin1 1=UTF-16 2=UTF-16BE 3=UTF-8）。 */
    function id3Syncsafe(b, o) {
        return ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
    }
    function id3Decode(b, start, end) {
        if (start >= end) return '';
        var enc = b[start];
        var s = start + 1, e = end;
        // 去掉尾部 0 字节
        while (e > s && b[e - 1] === 0) e--;
        var slice = b.subarray(s, e);
        try {
            if (enc === 0) return new TextDecoder('iso-8859-1').decode(slice);
            if (enc === 1) return new TextDecoder('utf-16').decode(slice);
            if (enc === 2) return new TextDecoder('utf-16be').decode(slice);
            return new TextDecoder('utf-8').decode(slice);
        } catch (err) {
            return '';
        }
    }
    function readId3(arrayBuffer) {
        var b = new Uint8Array(arrayBuffer);
        if (b.length < 10) return null;
        if (b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return null;   // "ID3"
        var ver = b[3];
        var flags = b[5];
        var tagSize = id3Syncsafe(b, 6);
        var pos = 10;
        if (flags & 0x40) {   // extended header
            var ext = (ver >= 4) ? id3Syncsafe(b, 10) : ((b[10] << 24) | (b[11] << 16) | (b[12] << 8) | b[13]);
            pos += (ver >= 4) ? ext : ext + 4;
        }
        var end = Math.min(b.length, 10 + tagSize);
        var out = { title: '', artist: '', album: '' };
        var guard = 0;
        while (pos + 10 <= end && guard++ < 400) {
            var id = String.fromCharCode(b[pos], b[pos + 1], b[pos + 2], b[pos + 3]);
            if (!/^[A-Z0-9]{4}$/.test(id)) break;
            var size = (ver >= 4) ? id3Syncsafe(b, pos + 4)
                : ((b[pos + 4] << 24) | (b[pos + 5] << 16) | (b[pos + 6] << 8) | b[pos + 7]);
            if (size <= 0 || pos + 10 + size > end) break;
            var dStart = pos + 10, dEnd = dStart + size;
            if (id === 'TIT2') out.title = id3Decode(b, dStart, dEnd).trim();
            else if (id === 'TPE1') out.artist = id3Decode(b, dStart, dEnd).trim();
            else if (id === 'TALB') out.album = id3Decode(b, dStart, dEnd).trim();
            else if (id === 'APIC' && !out.cover) {
                /* APIC：编码(1) + MIME(0结尾) + 图片类型(1) + 描述(0结尾) + 数据 */
                var p = dStart + 1, q = p;
                while (q < dEnd && b[q] !== 0) q++;
                var mime = '';
                try { mime = new TextDecoder('iso-8859-1').decode(b.subarray(p, q)); } catch (err) { mime = ''; }
                q++;                    // 跳过 MIME 结尾
                q++;                    // 图片类型
                var q2 = q;
                // 描述：按编码宽度算结尾（UTF-16 是双字节 0）
                var step = (b[dStart] === 1 || b[dStart] === 2) ? 2 : 1;
                while (q2 + step <= dEnd) {
                    if (b[q2] === 0 && (step === 1 || b[q2 + 1] === 0)) { q2 += step; break; }
                    q2 += step;
                }
                if (q2 < dEnd && mime.indexOf('image') >= 0) {
                    try {
                        out.cover = 'data:' + mime + ';base64,' +
                            btoa(Array.prototype.map.call(b.subarray(q2, dEnd), function (x) { return String.fromCharCode(x); }).join(''));
                    } catch (err) { /* 图太大就算了 */ }
                }
            }
            pos = dEnd;
        }
        return (out.title || out.artist || out.album || out.cover) ? out : null;
    }

    /* 从 File/Blob 读前 512KB 就够拿标签（封面图通常在 tag 里，可能更大，读 1MB 保险） */
    function readTagsFromBlob(blob) {
        return new Promise(function (resolve) {
            if (!blob || blob.size < 128) { resolve(null); return; }
            var head = blob.slice(0, Math.min(blob.size, 1024 * 1024));
            var fr = new FileReader();
            fr.onload = function () {
                try { resolve(readId3(fr.result)); } catch (e) { resolve(null); }
            };
            fr.onerror = function () { resolve(null); };
            fr.readAsArrayBuffer(head);
        });
    }

    /* 取 GM 的跨域请求能力。
       ★ 为什么不能直接引用 GM_xmlhttpRequest：
         播放器注入洛谷时是用 new Function(PLAYER_JS) 执行的，而 new Function 会
         **脱离篡改猴沙箱的作用域链**（它的作用域是全局作用域，不是外层闭包），
         所以沙箱里的 GM_* 在这里读不到。userscript 侧的 mountPlayer() 会先把可用的
         请求函数挂到 window.__bomGM 上，这里优先用它。
       独立 HTML 里没有 GM，也没有 CORS 头 ⇒ 返回 null，界面会提示原因。 */
    function getGMX() {
        try {
            if (window.__bomGM && typeof window.__bomGM.xmlhttpRequest === 'function') {
                return window.__bomGM.xmlhttpRequest;
            }
            if (typeof GM_xmlhttpRequest === 'function') return GM_xmlhttpRequest;
            if (typeof GM !== 'undefined' && GM && typeof GM.xmlHttpRequest === 'function') {
                return function (opt) {
                    /* GM.xmlHttpRequest 返回 Promise 风格，包一层兼容旧回调写法 */
                    return GM.xmlHttpRequest({
                        method: opt.method, url: opt.url, timeout: opt.timeout
                    }).then(function (res) {
                        if (opt.onload) opt.onload({ responseText: res.responseText, status: res.status });
                    })['catch'](function () {
                        if (opt.onerror) opt.onerror();
                    });
                };
            }
        } catch (e) { /* 忽略 */ }
        return null;
    }

    /* ---------- 从平台 API 拉信息（预留钩子）----------
       现在：独立 HTML 里没有 GM_xmlhttpRequest，且平台接口不发 CORS 头
             ⇒ 直接返回 null，界面上会提示"需要注入洛谷后才能用"。
       注入洛谷后：只要脚本 @grant 了 GM_xmlhttpRequest，这里就能真的拉。
       实测（Node 直连）：网易云 /api/song/detail?ids=[id] 返回 200，数据里有
       songs[0].name / songs[0].ar[0].name / songs[0].al.picUrl。
       ---------------------------------------------------------------------- */
    function fetchPlatformMeta(platform, id) {
        return new Promise(function (resolve) {
            var gmx = getGMX();
            if (!gmx || !platform || !id) { resolve(null); return; }

            var url = '', pick = null;
            if (platform === 'netease') {
                url = 'https://music.163.com/api/song/detail?ids=%5B' + encodeURIComponent(id) + '%5D';
                /* ★ 字段名实测（Node 直连过一遍）：这个接口返回的是**旧字段名**
                     artists: [{name}]        不是 ar
                     album:   {name, picUrl}  不是 al
                     duration: 毫秒            不是 dt
                     fee: 0/8 = 免费或低音质免费（能播），1 = VIP
                   —— 解析时两套都兼容，优先用新名。 */
                pick = function (j) {
                    var s = j && j.songs && j.songs[0];
                    if (!s) return null;
                    var al = s.al || s.album || {};
                    var ar = s.ar || s.artists || [];
                    return {
                        title: s.name || '',
                        artist: ar.map(function (a) { return a.name; }).filter(Boolean).join(' / '),
                        album: al.name || '',
                        cover: al.picUrl || al.blurPicUrl || '',
                        duration: (s.dt || s.duration || 0) / 1000,
                        fee: (typeof s.fee === 'number') ? s.fee : -1
                    };
                };
            } else {
                resolve(null); return;
            }

            gmx({
                method: 'GET',
                url: url,
                timeout: 8000,
                onload: function (res) {
                    var meta = null, err = '';
                    try {
                        var j = JSON.parse(res.responseText);
                        meta = pick(j);
                        if (!meta) err = '返回里没有 songs[0]（可能 ID 不存在或已下架）';
                    } catch (e) {
                        err = 'JSON 解析失败';
                    }
                    /* 记一条诊断，界面上能看到每次请求到底发生了什么 */
                    try {
                        window.__bomMetaLog = window.__bomMetaLog || [];
                        window.__bomMetaLog.push({
                            t: Date.now(), id: id, status: res.status,
                            ok: !!meta, err: err,
                            sample: String(res.responseText || '').slice(0, 120)
                        });
                        if (window.__bomMetaLog.length > 20) window.__bomMetaLog.shift();
                    } catch (e) { /* 忽略 */ }
                    resolve(meta);
                },
                onerror: function () {
                    try {
                        window.__bomMetaLog = window.__bomMetaLog || [];
                        window.__bomMetaLog.push({ t: Date.now(), id: id, status: 0, ok: false, err: 'onerror（请求发不出去，多半是 @connect 没放行）' });
                    } catch (e) { /* 忽略 */ }
                    resolve(null);
                },
                ontimeout: function () {
                    try {
                        window.__bomMetaLog = window.__bomMetaLog || [];
                        window.__bomMetaLog.push({ t: Date.now(), id: id, status: 0, ok: false, err: 'timeout（8 秒无响应）' });
                    } catch (e) { /* 忽略 */ }
                    resolve(null);
                }
            });
        });
    }


    function loadLib() {
        lib = []; pls = [];
        try {
            var raw = localStorage.getItem(LIB_KEY);
            if (raw) {
                var obj = JSON.parse(raw);
                if (Array.isArray(obj)) {
                    lib = obj;                       // 极早期格式
                } else {
                    lib = Array.isArray(obj.songs) ? obj.songs : [];
                    pls = Array.isArray(obj.playlists) ? obj.playlists : [];
                }
            } else {
                /* 从 v1 迁移：v1 是纯歌曲数组 */
                var old = localStorage.getItem(LIB_KEY_OLD);
                if (old) {
                    var arr = JSON.parse(old);
                    if (Array.isArray(arr)) lib = arr;
                }
            }
        } catch (e) { lib = []; pls = []; }
        if (!Array.isArray(lib)) lib = [];
        if (!Array.isArray(pls)) pls = [];
        /* 旧版本把 __objUrl 之类也存进去了 ⇒ 那些 blob URL 早就失效，
           读进来会造成「一打开就播不了」。统一清掉运行时字段。 */
        lib.forEach(function (s) {
            for (var k in s) {
                if (Object.prototype.hasOwnProperty.call(s, k) && k.slice(0, 2) === '__') delete s[k];
            }
        });
        /* 清理：歌单里已经不存在的 songId */
        pls.forEach(function (p) {
            if (!Array.isArray(p.songIds)) p.songIds = [];
            p.songIds = p.songIds.filter(function (sid) {
                return lib.some(function (s) { return s.id === sid; });
            });
            if (!p.mode) p.mode = 'order';
        });
        return lib;
    }
    function saveLib() {
        try {
            /* ★ 只存数据字段：`__` 开头的是运行时状态（blob URL、下载中标记），
               存进 localStorage 会变成死链接 —— 刷新后 __objUrl 指向一个早已失效的
               blob，播放时必 error 4。这个坑之前踩过。 */
            var out = lib.map(function (s) {
                var o = {};
                for (var k in s) {
                    if (!Object.prototype.hasOwnProperty.call(s, k)) continue;
                    if (k.slice(0, 2) === '__') continue;
                    o[k] = s[k];
                }
                return o;
            });
            localStorage.setItem(LIB_KEY, JSON.stringify({ songs: out, playlists: pls }));
        } catch (e) { /* 配额满了就算了 */ }
    }

    /* 把某个歌单（或全部）装进播放队列 */
    function buildQueue(playlistId) {
        curPlaylistId = playlistId || '';
        if (curPlaylistId) {
            var p = pls.filter(function (x) { return x.id === curPlaylistId; })[0];
            queue = p ? p.songIds.map(function (sid) {
                return lib.filter(function (s) { return s.id === sid; })[0];
            }).filter(Boolean) : [];
        } else {
            queue = lib.slice();
        }
        return queue;
    }

    /* 兼容层：现有代码到处在用 playlist[index]。让它始终是 queue 的别名，
       syncPlaylist('') = 全部歌曲，syncPlaylist(歌单id) = 那个歌单。 */
    function syncPlaylist(playlistId) {
        buildQueue(playlistId);
        playlist = queue;
        /* 队列换了（进了别的歌单 / 回到散曲）⇒ 模式按钮跟着变：
           歌单有自己的模式，散曲用全局模式。 */
        if (typeof applyModeButton === 'function') applyModeButton();
        return playlist;
    }

    /* 队列里放的就是 lib 里的歌曲对象，标题字段叫 title。
       早期有若干处写成 `.name`（那是不存在的字段），导致大标题一直空着、
       日志里也总出现「当前曲目: undefined」—— 这里统一兜一层。 */
    function trackTitle(t) {
        if (!t) return '';
        return t.title || t.name || '未命名';
    }

    /* 播放模式：跟歌单走 —— 在某个歌单里就是那个歌单的模式；
       散曲（队列 = 全部）时用一个全局模式，单独存一份。 */
    var MODE_KEY = 'bomPlayer.mode.v1';
    var globalMode = 'order';

    function loadGlobalMode() {
        try {
            var v = localStorage.getItem(MODE_KEY);
            for (var i = 0; i < MODES.length; i++) if (MODES[i].key === v) { globalMode = v; return; }
        } catch (e) { /* 忽略 */ }
    }
    function saveGlobalMode() {
        try { localStorage.setItem(MODE_KEY, globalMode); } catch (e) { /* 忽略 */ }
    }

    function currentMode() {
        if (curPlaylistId) {
            var p = pls.filter(function (x) { return x.id === curPlaylistId; })[0];
            if (p && p.mode) return p.mode;
        }
        return globalMode;
    }
    function setCurrentMode(mode) {
        if (curPlaylistId) {
            var p = pls.filter(function (x) { return x.id === curPlaylistId; })[0];
            if (p) { p.mode = mode; saveLib(); return; }
        }
        globalMode = mode;
        saveGlobalMode();
    }

    /* ---------- 字幕 ----------
       ★ 只认时间戳，**不依赖换行**：歌词可以是一整段连在一起的文本，
       靠 [mm:ss.xx] 切分。

       两趟处理（第一版只用一个正则，会漏掉「一行多个时间戳」的情况 ——
       像 [00:00.00][00:10.00]副歌 这种，两个时间点都应该指向"副歌"）：
         ① 先按"时间戳开头"把文本切段
         ② 每段里取出**所有**时间戳 + 剩下的文本，逐个建条目
       没有时间戳就不显示字幕（不再"按行均分" —— 猜出来的时间点没有意义）。 */
    function parseLrc(text) {
        if (!text || !text.trim()) return [];
        var out = [];
        var TS = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

        /* ★ 先处理 LRC 的元信息标签。
           它们没有 mm:ss 时间戳，但会粘在第一段文本前面，把第一句歌词带偏
           （比如 [length:03:20] 里那个 03:20 还会被当成时间戳）。
           offset 是整首歌词的偏移，单位毫秒、正数表示延后，必须真的应用上去，
           否则整首字幕会系统性提前/滞后。 */
        var offset = 0;
        text = String(text).replace(/\[offset:\s*([+-]?\d+)\s*\]/gi, function (_, v) {
            offset = (parseInt(v, 10) || 0) / 1000;
            return '';
        });
        text = text.replace(/^\s*\[(?:ti|ar|al|by|re|ve|length|sign|total):[^\]]*\]\s*$/gim, '');

        // ① 切段：每段以至少一个时间戳开头
        var segs = text.split(/(?=\[\d{1,3}:\d{2})/g);
        /* ★ pending：连续的时间戳如果自己后面没有文本（例如开头的 [00:00.00]
           紧跟着 [00:10.00]），要攒起来一起给下一段有文本的用。
           否则 0 秒那条会被当成"空行"丢掉（实测就是这样丢的）。 */
        var pending = [];
        for (var s = 0; s < segs.length; s++) {
            var seg = segs[s];
            if (!seg) continue;
            TS.lastIndex = 0;
            var times = [], m;
            while ((m = TS.exec(seg)) !== null) {
                var mm = parseInt(m[1], 10), ss = parseInt(m[2], 10);
                var frac = m[3] ? parseInt((m[3] + '00').slice(0, 3), 10) / 1000 : 0;
                times.push(mm * 60 + ss + frac);
                if (TS.lastIndex === m.index) TS.lastIndex++;
            }
            if (!times.length) continue;
            // ② 段内除时间戳外的文本；内部换行压成空格
            var line = seg.replace(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g, '')
                .replace(/\s*\r?\n\s*/g, ' ').trim();
            if (!line) { pending = pending.concat(times); continue; }   // 攒着，等下一段
            var all = pending.concat(times);
            pending = [];
            for (var k = 0; k < all.length; k++) out.push({ t: all[k] + offset, text: line });
        }
        out.sort(function (a, b) { return a.t - b.t; });
        return out;
    }
    function lrcLineAt(cues, t) {
        if (!cues.length) return '';
        var lo = 0, hi = cues.length - 1, ans = '';
        while (lo <= hi) {
            var mid = (lo + hi) >> 1;
            if (cues[mid].t <= t + 0.05) { ans = cues[mid].text; lo = mid + 1; } else { hi = mid - 1; }
        }
        return ans;
    }

    var curCues = [];
    var lastSub = null;
    var subRaf = 0;
    /* 没有歌词时歌词框里显示这句，而不是留一块空白（用户要求） */
    var NO_LYRIC_TEXT = '暂无歌词';

    /* 字幕自己跑一个 rAF 循环。
       不能挂在波形那个循环上 —— 频谱没接时那个循环根本不启动，
       字幕就只剩 timeupdate 的 4Hz（最多差 250ms，换句看着就是晚半拍）。
       rAF 每帧查一次，成本只有一次二分查找，且只在文字变化时才碰 DOM。 */
    function startSubtitleLoop() {
        if (subRaf) return;
        var tick = function () {
            if (!isPlaying) { subRaf = 0; return; }
            updateSubtitle();
            subRaf = requestAnimationFrame(tick);
        };
        subRaf = requestAnimationFrame(tick);
    }
    function stopSubtitleLoop() {
        if (subRaf) { cancelAnimationFrame(subRaf); subRaf = 0; }
    }

    /* 字幕行常驻：没有歌词时只把内容藏掉、位置留着，
       这样切到没歌词的歌、或者歌词还没拉到的时候，面板高度不会跳。 */
    function setSubtitleText(text) {
        if (text) {
            if (elSubtitle.textContent !== text) elSubtitle.textContent = text;
            elSubtitle.classList.remove('is-empty');
        } else {
            if (elSubtitle.textContent) elSubtitle.textContent = '';
            elSubtitle.classList.add('is-empty');
        }
    }

    function updateSubtitle() {
        /* 没歌词 / 还没到第一句时都要有内容：显示「暂无歌词」，
           那样框里不会是一片空，也不会因为空而看起来像坏了。 */
        if (!curCues.length || !audio) {
            if (lastSub !== NO_LYRIC_TEXT) { lastSub = NO_LYRIC_TEXT; setSubtitleText(NO_LYRIC_TEXT); }
            return;
        }
        var line = lrcLineAt(curCues, audio.currentTime) || NO_LYRIC_TEXT;
        if (line !== lastSub) { lastSub = line; setSubtitleText(line); }
    }

    /* ---------- 弹窗 ---------- */
    function openLib() {
        libMask.hidden = false;
        requestAnimationFrame(function () { libMask.classList.add('is-on'); });
        showList();
        renderLib();
    }
    function closeLib() {
        libMask.classList.remove('is-on');
        setTimeout(function () { libMask.hidden = true; }, 200);
    }
    function showList() {
        libListView.hidden = false;
        libEditView.hidden = true;
    }
    function showEdit(song) {
        libListView.hidden = true;
        libEditView.hidden = false;
        /* 来源切换是**双向**的：
             editing.newBlob → 保存时写成本地文件（会删掉旧直链）
             editing.newUrl  → 保存时写成直链（会删掉旧的本地 Blob）
           两者都为空就沿用原样。 */
        editing = { id: song.id, newBlob: null, newName: '', newUrl: '' };
        fTitle.value = song.title || '';
        fArtist.value = song.artist || '';
        fLrc.value = song.lrc || '';
        fSrcName.textContent = song.srcType === 'file'
            ? (song.fileName || '本地文件')
            : (song.url || '直链');
        fReplace.textContent = song.srcType === 'file' ? '替换文件' : '改为本地文件';
        fToUrl.textContent = song.srcType === 'url' ? '改直链地址' : '改用直链';
        // 输入行收起、清空；如果是直链就先预填当前地址，方便改
        fUrlRow.hidden = true;
        fUrl.value = song.srcType === 'url' ? (song.url || '') : '';
        /* 封面：显示当前值；清除/设置都先暂存在 editing 里，保存时才落地 */
        editing.newCover = '';
        editing.coverCleared = false;
        setCoverPreview(song.cover || '');
    }

    /* 编辑态封面预览 */
    function setCoverPreview(src) {
        if (src) {
            fCoverPrev.style.backgroundImage = 'url("' + String(src).replace(/"/g, '\\"') + '")';
            fCoverPrev.classList.add('has-img');
            fCoverPrev.textContent = '';
        } else {
            fCoverPrev.style.backgroundImage = '';
            fCoverPrev.classList.remove('has-img');
            fCoverPrev.textContent = '无';
        }
    }

    /* 图片压缩：封面不需要原图，缩到 320px + JPEG 0.82，10~30KB 就够。
       为什么要压：封面以 data URI 存在 localStorage（配额约 5MB），
       一张原图就可能撑爆。 */
    function shrinkImage(file) {
        return new Promise(function (resolve) {
            var url = URL.createObjectURL(file);
            var img = new Image();
            img.onload = function () {
                try {
                    var max = 320;
                    var s = Math.min(1, max / Math.max(img.width, img.height));
                    var w = Math.max(1, Math.round(img.width * s));
                    var h = Math.max(1, Math.round(img.height * s));
                    var cv = document.createElement('canvas');
                    cv.width = w; cv.height = h;
                    var ctx = cv.getContext('2d');
                    ctx.drawImage(img, 0, 0, w, h);
                    URL.revokeObjectURL(url);
                    resolve(cv.toDataURL('image/jpeg', 0.82));
                } catch (e) {
                    URL.revokeObjectURL(url);
                    resolve('');
                }
            };
            img.onerror = function () { URL.revokeObjectURL(url); resolve(''); };
            img.src = url;
        });
    }

    function fmtDur(d) {
        if (!d || !isFinite(d) || d <= 0) return '';
        return fmt(d);
    }

    /* 折叠状态的歌单（只影响显示） */
    var collapsedPls = {};

    /* 歌单文件夹行 */
    function makePlaylistRow(p) {
        var li = document.createElement('li');
        var isCollapsed = !!collapsedPls[p.id];
        li.className = 'lib-pl' + (p.id === curPlaylistId ? ' is-active' : '');

        var caret = document.createElement('button');
        caret.className = 'lib-mini lib-pl-caret';
        caret.textContent = isCollapsed ? '▸' : '▾';
        caret.title = isCollapsed ? '展开' : '收起';
        caret.addEventListener('click', function (e) {
            e.stopPropagation();
            collapsedPls[p.id] = !p.id in collapsedPls && !collapsedPls[p.id];
            collapsedPls[p.id] = !isCollapsed;
            renderLib();
        });

        var cover = document.createElement('div');
        cover.className = 'lib-item-cover lib-pl-cover';
        cover.textContent = '📁';
        if (p.cover) {
            var im = document.createElement('img');
            im.src = p.cover;
            im.alt = '';
            im.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:inherit';
            cover.textContent = '';
            cover.appendChild(im);
        }

        var meta = document.createElement('div');
        meta.className = 'lib-item-meta';
        var t = document.createElement('div');
        t.className = 'lib-item-title';
        t.textContent = p.name || '歌单';
        var sub = document.createElement('div');
        sub.className = 'lib-item-sub';
        var mi = modeInfo(p.mode);
        sub.textContent = (p.songIds || []).length + ' 首 · ' + mi.icon + ' ' + mi.name +
            (p.platform === 'netease' ? ' · 网易云' : '');
        meta.appendChild(t);
        meta.appendChild(sub);

        var btns = document.createElement('div');
        btns.className = 'lib-item-btns';
        /* 播放模式按钮已经从歌单行移走了（用户要求：模式切换放控制行左侧，不做独立按钮） */
        // 播放整个歌单
        var bPlay = document.createElement('button');
        bPlay.className = 'lib-mini';
        bPlay.textContent = '▶';
        bPlay.title = '播放这个歌单';
        bPlay.addEventListener('click', function (e) {
            e.stopPropagation();
            syncPlaylist(p.id);
            if (!playlist.length) return;
            loadTrack(0, true);
            closeLib();
        });
        btns.appendChild(bPlay);

        li.appendChild(caret);
        li.appendChild(cover);
        li.appendChild(meta);
        li.appendChild(btns);
        li.addEventListener('click', function () {
            /* 点行本身 = 切到这个歌单（不自动播），方便看里面的歌 */
            syncPlaylist(p.id);
            renderLib();
        });
        return li;
    }

    function renderLib() {
        try { ncmMountLoginButton(); } catch (e) { /* 忽略 */ }
        libItems.innerHTML = '';
        libCount.textContent = lib.length + ' 首' + (pls.length ? ' · ' + pls.length + ' 个歌单' : '');
        libEmpty.hidden = lib.length > 0 || pls.length > 0;

        /* ① 先渲染歌单文件夹 */
        pls.forEach(function (p) {
            libItems.appendChild(makePlaylistRow(p));
            // 展开状态下渲染里面的歌
            if (!collapsedPls[p.id]) {
                (p.songIds || []).forEach(function (sid) {
                    var s = lib.filter(function (x) { return x.id === sid; })[0];
                    if (s) libItems.appendChild(makeSongRow(s, true, p.id));
                });
            }
        });

        /* ② 再渲染散曲区 —— 「属于歌单」一律按 songIds 引用判断，不看单归属字段。
           这样同一首歌可以被多个歌单引用（用户要求：不同歌单允许有同名歌，
           歌曲本体只存一份，歌单只是引用）。 */
        var inPl = playlistRefSet();
        lib.forEach(function (s) {
            if (inPl[s.id]) return;
            libItems.appendChild(makeSongRow(s, false, ''));
        });
    }

    /* 被任意歌单引用到的 songId 集合 */
    function playlistRefSet() {
        var set = {};
        pls.forEach(function (p) {
            (p.songIds || []).forEach(function (sid) { set[sid] = true; });
        });
        return set;
    }

    /* 单首歌的行。
       ownerId = 这行是在哪个歌单里渲染的（散曲区传 ''）。
       ★ 点歌时必须用它来装队列：以前用的是 s.playlistId，那是「单归属」字段，
         改成 songIds 引用之后它要么是空、要么还是旧歌单，于是队列被装成「全部歌」，
         下标对不上 ⇒ 点了 A 播的是 B（用户反馈「我都选完歌了为啥播的不是那首」）。 */
    function makeSongRow(s, isInPlaylist, ownerId) {
        var gi = queue.indexOf(s);
        var li = document.createElement('li');
        li.className = 'lib-item' + (gi >= 0 && gi === index ? ' is-current' : '') + (isInPlaylist ? ' is-in-pl' : '');
        li.setAttribute('data-id', s.id);
        {
            var cov = document.createElement('div');
            cov.className = 'lib-item-cover';
            cov.textContent = (s.title || '♪').slice(0, 1).toUpperCase();

            var meta = document.createElement('div');
            meta.className = 'lib-item-meta';
            var t = document.createElement('div');
            t.className = 'lib-item-title';
            t.textContent = s.title || '未命名';
            var sub = document.createElement('div');
            sub.className = 'lib-item-sub';
            var bits = [];
            if (s.__loading) {
                bits.push('正在获取信息…');
            } else {
                if (s.artist) bits.push(s.artist);
                if (s.album) bits.push(s.album);
                if (s.duration) bits.push(fmtDur(s.duration));
                /* 来源：带平台的用徽标显示（见下面 sub 的渲染），不占文字；
                   本地文件和普通直链没有徽标，仍用文字标一下 */
                if (s.srcType === 'file') {
                    bits.push('本地文件');
                } else if (!(s.platform && s.platformId)) {
                    bits.push('直链' + hostOf(s.url));
                }
                /* 音频缓存状态：导入时后台下好的会打上 cached，播放时直链被拦就直接用它 */
                if (s.srcType === 'url') {
                    if (s.__fetching) bits.push('缓存中…');
                    else if (s.cached) bits.push('✓ 已缓存');
                }
                if (s.lrc) bits.push('字幕');
                /* 版权受限 / 拿不到音频不再用文字，改由整行的斜纹遮罩 + 胶囊表达 */
            }
            /* 来源徽标放在最前面（有平台且有平台内 ID 时），后面才是歌手/专辑等文字 */
            if (!s.__loading && s.platform && s.platformId && PLATFORM_ICONS[s.platform]) {
                var ico = document.createElement('img');
                ico.className = 'lib-src-ico';
                ico.src = PLATFORM_ICONS[s.platform];
                ico.alt = platformName(s.platform);
                ico.title = platformName(s.platform) + ' #' + s.platformId;
                ico.draggable = false;
                sub.appendChild(ico);
            }
            var subText = document.createElement('span');
            subText.className = 'lib-item-sub-text';
            subText.textContent = bits.join(' · ');
            sub.appendChild(subText);
            /* 有嵌入封面就显示封面（ID3 的 APIC），否则用首字母 */
            if (s.cover) {
                var img = document.createElement('img');
                img.src = s.cover;
                img.alt = '';
                img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:inherit';
                cov.textContent = '';
                cov.appendChild(img);
            }
            meta.appendChild(t);
            meta.appendChild(sub);

            var btns = document.createElement('div');
            btns.className = 'lib-item-btns';
            var bEdit = document.createElement('button');
            bEdit.className = 'lib-mini';
            bEdit.textContent = '✎';
            bEdit.title = '编辑';
            bEdit.addEventListener('click', function (e) { e.stopPropagation(); showEdit(s); });
            var bDel = document.createElement('button');
            bDel.className = 'lib-mini';
            bDel.textContent = '🗑';
            bDel.title = '删除';
            bDel.addEventListener('click', function (e) {
                e.stopPropagation();
                if (!confirm('删除「' + (s.title || '未命名') + '」？')) return;
                var at = lib.indexOf(s);
                var wasCurrent = (playlist[index] && playlist[index].id === s.id);
                lib.splice(at, 1);
                saveLib();
                /* 音频数据一起删：本地文件在 IndexedDB 里，直链歌下载过的缓存也在同一个
                   store（同一个 id 作 key），所以不管哪种来源都删。 */
                dbDel(s.id);
                releaseObjUrl(s);
                syncPlaylist();
                /* ★ 删的是正在播的那首：必须停下来，否则 audio.src 还指着旧 blob，
                   会继续放那一首（用户反馈：「仍播放已经删除的本地文件」）。 */
                if (wasCurrent) {
                    clearResume();
                    stopAndClear();
                    if (playlist.length) {
                        index = Math.min(at, playlist.length - 1);
                        loadTrack(index, false);
                        var sp = elTitle.firstElementChild;
                        if (sp) sp.textContent = trackTitle(playlist[index]);
                    } else {
                        index = 0;
                        stopAndClear();
                        var sp0 = elTitle.firstElementChild;
                        if (sp0) sp0.textContent = '未选择音频';
                        elSub.textContent = '点封面选择文件，或拖入窗口';
                        elCur.textContent = '0:00';
                        elDur.textContent = '0:00';
                    }
                } else if (at < index) {
                    index = Math.max(0, index - 1);
                }
                renderLib();
            });
            btns.appendChild(bEdit);
            btns.appendChild(bDel);

            /* 播不了的歌：整行铺斜纹 + 中央胶囊（方案 C）。
               遮罩只覆盖封面和文字，右侧的修改 / 删除按钮留在遮罩外，照常可点。 */
            var blockedLabel = '';
            if (s.unplayable) blockedLabel = '⚠ 无法播放';
            /* ★ 已经缓存到本地的歌不再挂「版权受限」：fee 只是元数据，
               校验/下载成功说明音频已经拿到了，标签得跟着实际情况走。 */
            else if (!s.cached && typeof s.fee === 'number' && s.fee !== 0 && s.fee !== 8) {
                blockedLabel = '⚠ 版权受限';
            }
            if (blockedLabel) {
                li.classList.add('is-blocked');
                var blind = document.createElement('div');
                blind.className = 'lib-blind';
                var blindLabel = document.createElement('span');
                blindLabel.className = 'lib-blind-label';
                blindLabel.textContent = blockedLabel;
                blind.appendChild(blindLabel);
                li.appendChild(blind);
            }

            li.appendChild(cov);
            li.appendChild(meta);
            li.appendChild(btns);
            li.addEventListener('click', function () {
                /* 用户要求：列表里不能选不能播的歌。点了只提示，不切曲目、不关弹窗。 */
                if (!isPlayable(s)) {
                    libImportHint.textContent = '「' + (s.title || '未命名') + '」播不了（' +
                        (s.unplayable ? '拿不到音频' : '版权受限') + '），列表里已经标出来了';
                    log('lib', '点了不可播的歌，忽略', { title: s.title });
                    return;
                }
                /* 点歌 ⇒ 把它所在的歌单（散曲就是全部）装进队列，再从它开始播。
                   ownerId 必须来自渲染上下文，不能读 s.playlistId（见函数头注释）。 */
                syncPlaylist(ownerId || '');
                var qi = queue.indexOf(s);
                if (qi < 0) qi = 0;
                loadTrack(qi, true);
                closeLib();
            });
        }
        return li;
    }

    /* 把一批 File 写进库（顺便读 ID3 标签填歌名/作者/封面） */
    function addFiles(files) {
        var list = [].slice.call(files).filter(function (f) {
            return /^audio\//.test(f.type) || /\.(mp3|flac|m4a|aac|ogg|opus|wav|webm)$/i.test(f.name);
        });
        if (!list.length) return Promise.resolve(0);

        var added = [];
        var wasEmpty = lib.length === 0;

        /* 逐首入库 + 节流渲染：一批几十首时，"全部写完再刷"会让面板长时间毫无变化，
           看起来像卡住了。这里每首写成功就进列表，渲染按 120ms 合并。 */
        var renderTimer = 0;
        function scheduleRender() {
            if (renderTimer) return;
            renderTimer = setTimeout(function () {
                renderTimer = 0;
                try { renderLib(); } catch (e) { /* 忽略 */ }
            }, 120);
        }

        var jobs = list.map(function (f) {
            var id = uid();
            var song = {
                id: id,
                title: f.name.replace(/\.[^.]+$/, ''),
                artist: '',
                album: '',
                cover: '',
                platform: '',
                platformId: '',
                srcType: 'file',
                url: '',
                fileName: f.name,
                lrc: '',
                duration: 0,
                playlistId: ''
            };
            return dbPut(id, f).then(function (ok) {
                if (!ok) return null;          // 没写进库的**不进列表**：否则留下点了播不出的幽灵歌
                return readTagsFromBlob(f).then(function (tags) {
                    if (tags) {
                        if (tags.title) song.title = tags.title;
                        if (tags.artist) song.artist = tags.artist;
                        if (tags.album) song.album = tags.album;
                        if (tags.cover) song.cover = tags.cover;
                    }
                    return song;
                }, function () { return song; });   // 读标签失败不影响入库
            }).then(function (s) {
                if (!s) return null;
                lib.push(s);
                added.push(s);
                scheduleRender();
                return s;
            }).catch(function (err) {
                /* 只有「写库成功、但歌还没进列表」才需要回滚：这时音频已落库却没人引用，
                   不清掉就是一条白占配额的孤儿记录。已经在列表里的绝不能删。 */
                if (lib.indexOf(song) < 0) {
                    try { dbDel(id); } catch (e) { /* 忽略 */ }
                    log('error', '本地音频导入失败（已回滚写入）', { error: String(err), name: f.name });
                } else {
                    log('error', '本地音频导入收尾失败（保留已入库的音频）', { error: String(err), name: f.name });
                }
                return null;
            });
        });

        return Promise.all(jobs).then(function (results) {
            var failedNames = list.filter(function (f, i) { return !results[i]; })
                .map(function (f) { return f.name; });
            /* 成功的已经逐首 push 过了，这里只做一次落盘 + 队列同步 + 收尾渲染。 */
            if (added.length) {
                saveLib();
                syncPlaylist();
                try { renderLib(); } catch (e) { /* 忽略 */ }
                if (wasEmpty && playlist.length) loadTrack(0, false);
            }
            log('lib', '上传音频', {
                count: added.length, failed: failedNames.length,
                names: list.map(function (f) { return f.name; }),
                failedNames: failedNames
            });
            /* 失败一定要说；成功只在库面板里说 —— 面板外 elSub 正显示着曲目/进度，
               为了报个"已添加 N 首"把它盖掉反而是噪音。 */
            if (failedNames.length) reportImportResult(added.length, failedNames.length);
            else if (added.length && isLibOpen()) reportImportResult(added.length, 0);
            return added.length;
        });
    }

    /* 库面板是模态遮罩，而上传入口就在面板里 —— 这时写 elSub（播放器那行状态文字）
       用户是看不见的，得写到面板自己的提示位（#lib-import-hint，直链导入/校验都用它）。 */
    function isLibOpen() {
        try { return !!libMask && !libMask.hidden; } catch (e) { return false; }
    }
    function reportImportResult(okCount, failCount) {
        var reason = '（可能是空间不足，或浏览器禁用了本地存储）';
        var msg;
        if (failCount && okCount) msg = '已添加 ' + okCount + ' 首，' + failCount + ' 首没能写入本地库' + reason;
        else if (failCount) msg = failCount + ' 首' + (failCount > 1 ? '都' : '') + '没能写入本地库' + reason;
        else msg = '已添加 ' + okCount + ' 首';
        if (isLibOpen() && libImportHint) { libImportHint.textContent = msg; return; }
        if (elSub) elSub.textContent = msg;
    }

    /* =======================================================================
       歌单 / 批量导入
       -----------------------------------------------------------------------
       行得通的与行不通的（都实测过）：
         ✔ 网易云单曲外链 **能直接当 <audio src> 播**：
             https://music.163.com/song/media/outer/url?id=<数字ID>.mp3
             实测 id=33894312 → loadedmetadata，时长 267 秒。
             但**只有免费/有版权的歌能播**，换一首没版权的就 error code 4。
         ✘ 歌单接口（/api/v6/playlist/detail）虽然返回 200 和完整数据，
           但 **不发 Access-Control-Allow-Origin** ⇒ 浏览器 fetch 必被拦。
         ⇒ 所以「歌单自动导入」只能在**注入洛谷后**用篡改猴的 GM_xmlhttpRequest 做。

       现在能立刻用的：
         · 一行一条批量粘贴
         · 纯数字 / /song?id=123  → 合成网易云外链直链
         · 任何音频直链           → 直接用
         · 歌单链接               → 识别出来并明确告知"需要注入洛谷后才能解析"
       ======================================================================= */

    /* =======================================================================
       批量补全平台信息
       -----------------------------------------------------------------------
       为什么需要单独一套：
         用歌曲 ID 导入时，我们只能立刻拼出外链、给一个临时标题（"网易云 123"）。
         真实歌名/作者/封面要去平台 API 拉，而那是**异步**的 —— 界面上就会出现
         "先是临时名、过一会儿才变成真名"的不同步感。

       处理方式：
         · 导入后立刻给这些歌打 __loading 标记，副标题显示"正在获取信息…"，
           用户知道它在拉，不会以为是 bug
         · **串行**拉取（一次一个），不要一次并发 100 个请求打爆接口
         · 每个失败就保留临时名（用户可以手动编辑），不阻塞后面的
         · 拉完清标记、重渲染一次
       ======================================================================= */
    function enrichSongs(songs, onDone) {
        var list = (songs || []).filter(function (s) {
            return s && s.srcType === 'url' && s.platformId && s.platform === 'netease';
        });
        /* ★ 即使没有 GM、或这几首不需要补全，也要按标题合并一次 ——
           否则单曲导入时（临时名 → 用户手改 / 文件名撞名）会留下重复条目。
           用户反馈「去重不止歌单要去重，导入单曲也要」。 */
        function finishWithDedupe(ok, fail) {
            dedupeByIdentity();
            if (onDone) onDone(ok, fail);
        }
        if (!list.length) { finishWithDedupe(0, 0); return; }
        if (!getGMX()) { finishWithDedupe(0, list.length); return; }

        list.forEach(function (s) { s.__loading = true; });
        renderLib();

        var i = 0, ok = 0, fail = 0;
        function step() {
            if (i >= list.length) {
                list.forEach(function (s) { s.__loading = false; });
                saveLib();
                renderLib();
                finishWithDedupe(ok, fail);
                return;
            }
            var s = list[i++];
            fetchPlatformMeta(s.platform, s.platformId).then(function (meta) {
                if (meta) {
                    if (meta.title) s.title = meta.title;
                    if (meta.artist) s.artist = meta.artist;
                    if (meta.album) s.album = meta.album;
                    if (meta.cover) s.cover = meta.cover;
                    if (meta.duration) s.duration = meta.duration;
                    ok++;
                } else {
                    fail++;                       // 保留临时名，不阻塞
                }
                saveLib();
                renderLib();
                step();                           // 串行
            })['catch'](function () {
                fail++;
                step();
            });
        }
        step();
    }

    /* =======================================================================
       日志（可导出）
       -----------------------------------------------------------------------
       目的：用户报问题时，光看截图没法定位。这里把关键动作都记下来，
       一键下载成 .txt，直接就能对着看是哪一步断了。

       记录内容：
         · 环境：UA、视口、GM 授予的 @grant、播放器是否注入成功
         · 每次切歌：来源类型、URL 前缀、是否接了 analyser、播放结果
         · 每次平台 API：ID、HTTP 状态、成功与否、错误原因、响应片段
         · 每次自动播放被拦、每次来源切换、每次删除
       ======================================================================= */
    var LOG = [];
    function log(tag, msg, data) {
        try { if (typeof window !== 'undefined') window.__slLog = log; } catch (e) { /* 忽略 */ }
        try {
            LOG.push({
                t: Date.now(),
                tag: tag,
                msg: msg,
                data: (data === undefined) ? '' : (typeof data === 'string' ? data : JSON.stringify(data))
            });
            if (LOG.length > 600) LOG.shift();
            try { window.__bomLog = LOG; } catch (e2) { /* 忽略 */ }
        } catch (e) { /* 忽略 */ }
    }

    function downloadLog() {
        var lines = [];
        lines.push('BigBallOfMud Luogu · 音乐播放器日志');
        lines.push('导出时间: ' + new Date().toString());
        lines.push('页面: ' + location.href);
        lines.push('UA: ' + navigator.userAgent);
        lines.push('视口: ' + window.innerWidth + 'x' + window.innerHeight);
        try {
            lines.push('脚本版本: ' + ((window.__bomGM && window.__bomGM.ver) || '(读不到)'));
        lines.push('GM 桥接: ' + JSON.stringify(window.__bomGM || null));
        } catch (e) { lines.push('GM 桥接: (读不到)'); }
        lines.push('曲目数: ' + lib.length + '　歌单数: ' + pls.length +
            '　当前队列: ' + queue.length + '（' + (curPlaylistId || '全部') + '）');
        var curSong = (playlist && index >= 0 && index < playlist.length) ? playlist[index] : null;
        lines.push('当前曲目: ' + (curSong ? (trackTitle(curSong) + '（' + (curSong.id || '') + '）') : '(无)') +
            '　index: ' + index + '/' + (playlist ? playlist.length : 0) +
            '　播放模式: ' + currentMode());
        lines.push('面板尺寸: ' + (function () {
            try {
                var r = panel.getBoundingClientRect();
                return Math.round(r.width) + 'x' + Math.round(r.height) +
                    ' @ ' + Math.round(r.left) + ',' + Math.round(r.top);
            } catch (e) { return '(读不到)'; }
        })());
        lines.push('吸附: ' + (root.getAttribute('data-dock-h') || '?') + ' / ' + (root.getAttribute('data-dock-v') || '?'));
        lines.push('滤镜: ' + (function () {
            try { return getComputedStyle(panel).backdropFilter; } catch (e) { return '(读不到)'; }
        })());
        lines.push('--------------------------------------------');
        if (!LOG.length) lines.push('(没有日志)');
        LOG.forEach(function (x) {
            var d = new Date(x.t);
            var hh = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) +
                ':' + ('0' + d.getSeconds()).slice(-2) + '.' + ('00' + d.getMilliseconds()).slice(-3);
            lines.push(hh + '  [' + x.tag + '] ' + x.msg + (x.data ? '  ' + x.data : ''));
        });
        /* 平台 API 的原始记录也附上 */
        try {
            if (window.__bomMetaLog && window.__bomMetaLog.length) {
                lines.push('--------------------------------------------');
                lines.push('平台 API 原始记录：');
                window.__bomMetaLog.forEach(function (m) {
                    lines.push(JSON.stringify(m));
                });
            }
        } catch (e) { /* 忽略 */ }

        var text = lines.join('\r\n');
        try {
            var blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
            var url = URL.createObjectURL(blob);
            var a = document.createElement('a');
            var ts = new Date();
            var pad = function (n) { return ('0' + n).slice(-2); };
            a.download = 'bom-player-log-' + ts.getFullYear() + pad(ts.getMonth() + 1) + pad(ts.getDate()) +
                '-' + pad(ts.getHours()) + pad(ts.getMinutes()) + pad(ts.getSeconds()) + '.txt';
            a.href = url;
            document.body.appendChild(a);
            a.click();
            setTimeout(function () {
                try { document.body.removeChild(a); } catch (e) {}
                URL.revokeObjectURL(url);
            }, 1500);
            libImportHint.innerHTML = '日志已下载（' + LOG.length + ' 条记录，' + text.length + ' 字符）';
        } catch (e) {
            libImportHint.textContent = '日志下载失败：' + (e && e.message);
        }
    }

    /* 批量拉歌曲详情。
       ★ 为什么需要它：网易云 /api/v6/playlist/detail 返回的 playlist.tracks
         只给**前 10 首**（实测：歌单 100+ 首时 tracks 只有 10 条），
         但 playlist.trackIds 是**完整列表** —— 所以直接用 tracks 建条目
         只会得到 10 首。
       做法：按 trackIds 建全量条目，再用这个函数把详情补齐。
       ids 参数支持一次传多个（逗号分隔、编码成 %2C），这里按 100 个一批，
       避免 URL 过长。 */
    function fetchSongDetails(ids) {
        return new Promise(function (resolve) {
            var gmx = getGMX();
            if (!gmx || !ids.length) { resolve({}); return; }
            var out = {};
            var batches = [];
            for (var i = 0; i < ids.length; i += 100) batches.push(ids.slice(i, i + 100));
            var bi = 0;
            function step() {
                if (bi >= batches.length) { resolve(out); return; }
                var b = batches[bi++];
                gmx({
                    method: 'GET',
                    url: 'https://music.163.com/api/song/detail?ids=%5B' + b.join('%2C') + '%5D',
                    timeout: 12000,
                    onload: function (res) {
                        try {
                            var j = JSON.parse(res.responseText);
                            /* ★ 版权信息不在 songs 里，在 privileges 数组里（fee: 0/8 免费，
                               1 = VIP，4 = 付费专辑）。以前只取 songs，于是 VIP 歌的 fee
                               一直是空的 —— 列表里不显示「版权受限」，切歌时也被当成能播。 */
                            var priv = {};
                            (j.privileges || []).forEach(function (p) {
                                if (p && p.id) priv[String(p.id)] = p;
                            });
                            (j.songs || []).forEach(function (s) {
                                if (!s || !s.id) return;
                                var pr = priv[String(s.id)];
                                if (pr && typeof pr.fee === 'number') s.fee = pr.fee;
                                out[String(s.id)] = s;
                            });
                        } catch (e) { /* 这一批失败就跳过 */ }
                        step();
                    },
                    onerror: function () { step(); },
                    ontimeout: function () { step(); }
                });
            }
            step();
        });
    }

    /* =======================================================================
       按标题去重
       -----------------------------------------------------------------------
       场景：先手动加了一首「情非得已」（可能只有临时名、信息不全），
       后来导入的歌单里也有同一首 ⇒ 现在会多出一条重复的。

       规则：**标题相同就当成同一首**（trim + 不区分大小写），用新数据覆盖旧条目，
       而不是新增。覆盖时：
         · 歌名/作者/专辑/封面/时长/来源 以新的为准
         · 字幕（lrc）新数据通常没有 ⇒ 保留旧的，别把用户写的歌词冲掉
         · 保留旧的 id，这样歌单里的引用不会断
         · 旧的是本地文件、新的是直链 ⇒ 把旧的 IndexedDB blob 删掉，别留垃圾
       ======================================================================= */
    /* 按标题查**同一个容器**里的歌。
       容器 = 某个歌单（限定在该歌单内查），或散曲区（playlistId 为空）。
       用户明确要求「不同歌单的歌曲名可以相同」，所以绝不能全局按标题匹配 ——
       否则导入歌单 B 时会把歌单 A 里的同名歌覆盖掉。 */
    function findByTitle(title, playlistId) {
        var k = String(title || '').trim().toLowerCase();
        if (!k) return null;
        var want = playlistId || '';
        for (var i = 0; i < lib.length; i++) {
            var s = lib[i];
            if (String(s.title || '').trim().toLowerCase() !== k) continue;
            if ((s.playlistId || '') !== want) continue;
            return s;
        }
        return null;
    }

    /* 用新数据覆盖旧条目，返回覆盖后的对象（没有旧的返 null） */
    function replaceByTitle(nw) {
        var old = findByTitle(nw.title, nw.playlistId);
        if (!old) return null;
        var wasFile = old.srcType === 'file';
        var willUrl = nw.srcType === 'url' && !!nw.url;

        if (nw.title) old.title = nw.title;
        if (nw.artist) old.artist = nw.artist;
        if (nw.album) old.album = nw.album;
        if (nw.cover) old.cover = nw.cover;
        if (nw.duration) old.duration = nw.duration;
        if (willUrl) {
            var urlChanged = old.url !== nw.url;
            old.srcType = 'url';
            old.url = nw.url;
            old.fileName = '';
            old.platform = nw.platform || '';
            old.platformId = nw.platformId || '';
            /* 换了来源（本地文件被直链替换，或直链地址变了）⇒ 旧 blob 都作废 */
            if (wasFile || urlChanged) {
                try { dbDel(old.id); } catch (e) { /* 忽略 */ }
                old.__objUrl = null;
            }
        } else if (nw.srcType === 'file' && nw.fileName) {
            old.srcType = 'file';
            old.fileName = nw.fileName;
        }
        /* lrc 不覆盖：新数据一般没有歌词，别清掉用户自己写的。
           归属也不在这里改 —— 歌单用 songIds 引用，一首歌可以被多个歌单引用，
           没有「唯一归属」这回事。 */
        old.__replaced = true;
        return old;
    }

    /* =======================================================================
       按「身份」去重，限定在同一个容器内
       -----------------------------------------------------------------------
       容器 = 某个歌单，或散曲区（没有被任何歌单引用的那些）。
       身份 = 平台 ID（网易云歌曲 ID 之类）优先，其次 URL / 文件名。

       规则（用户明确要求）：
         · **同一个歌单里**，同一个平台 ID 只能有一条 —— 自动合并，多余的直接删掉
         · **不同歌单之间**互不影响：同名、甚至同一个 ID 出现在两个歌单里都允许
           （歌曲本体只存一份，两个歌单各自引用同一个 songId）
         · 散曲区同样按 ID 去重
       保留**先出现的**那条（它的 id 可能已被引用），把重复的那条删掉。
       ======================================================================= */
    function songIdentity(s) {
        if (!s) return '';
        if (s.platform && s.platformId) return s.platform + ':' + String(s.platformId);
        if (s.srcType === 'url' && s.url) return 'url:' + s.url;
        if (s.srcType === 'file' && s.fileName) return 'file:' + s.fileName;
        return 'id:' + s.id;      // 兜底：拿不到身份就不合并
    }

    function dedupeByIdentity() {
        var removed = 0;
        var byId = {};
        lib.forEach(function (s) { byId[s.id] = s; });

        /* ① 每个歌单内部去重（含清理指向已删歌曲的悬空 songId） */
        pls.forEach(function (p) {
            var seen = {};
            var kept = [];
            (p.songIds || []).forEach(function (sid) {
                var s = byId[sid];
                if (!s) return;                    // 歌已经不在库里了
                var k = songIdentity(s);
                if (seen[k]) { removed++; return; } // 同歌单里已有同一首
                seen[k] = true;
                kept.push(sid);
            });
            p.songIds = kept;
        });

        /* ② 散曲区去重 */
        var used = playlistRefSet();
        var seen = {};
        for (var i = 0; i < lib.length; i++) {
            var s = lib[i];
            if (used[s.id]) continue;
            var k = songIdentity(s);
            if (seen[k]) {
                lib.splice(i, 1);
                i--;
                removed++;
            } else {
                seen[k] = s;
            }
        }

        if (removed) {
            saveLib();
            syncPlaylist();
            renderLib();
            log('import', '按 ID 去重', { removed: removed });
        }
        return removed;
    }

    /* =======================================================================
       跨页续播
       -----------------------------------------------------------------------
       洛谷有两种跳转：
         · 新前端（columba）是 SPA ⇒ 页内路由不刷新 ⇒ audio 一直活着，天然续播
         · 旧前端页面 / 直接刷新 ⇒ 整页重载 ⇒ audio 销毁，需要恢复

       做法：把「哪首歌 + 播到几秒 + 是否在播 + 属于哪个歌单」存进 localStorage
       （同域名所有页面共享），新页面加载时读出来恢复。

       一个绕不过去的限制：新页面没有用户手势，play() 必被拒 ⇒ 走 armOncePlay，
       提示「点一下继续播放：歌名」，用户点任意处就接着放。
       ---------------------------------------------------------------
       ★ 状态每 3 秒存一次（timeupdate 里节流），并在 pagehide / beforeunload
         各存一次 —— 只靠 beforeunload 在移动端和崩溃时可能丢。
       ======================================================================= */
    var RESUME_KEY = 'bomPlayer.resume.v1';
    var pendingSeek = 0;   // 续播时要跳到的时间点，等 audio 加载完再应用
    var lastResumeSave = 0;
    /* 用户是不是**主动**按了暂停。
       pause 事件分两种情况：用户点的暂停、以及页面隐藏 / 卸载时浏览器自己按的。
       只有后者应该被记成「本来在播」，下次进页面才继续；前者必须记成「没在播」。 */
    /* 播放意图统一走 wantPlay（= !APlayer.paused），不再单独维护 userPaused。 */
    var unloading = false;

    function saveResume() {
        try {
            if (!audio || !playlist[index]) return;
            /* 「之前在播」= 用户没有主动暂停，而且播放位置确实走起来了。
               页面卸载 / 切走标签页时浏览器会自己 pause，那种不算用户暂停；
               duration 也不参与判断（直链还没出元数据时是 NaN）。 */
            /* 用户明确暂停过，就一律当作「不打算继续听」，
               不管 isPlaying 那一刻是什么值（UI 更新和状态记录的顺序不能互相牵制）。 */
            var wasPlaying = wantPlay && (isPlaying || (audio.currentTime > 0.5 && !audio.ended));
            var st = {
                songId: playlist[index].id,
                playlistId: curPlaylistId || '',
                t: Math.max(0, audio.currentTime || 0),
                playing: !!wasPlaying,
                at: Date.now()
            };
            try {
                window.__bomLastSave = {
                    wantPlay: wantPlay, isPlaying: isPlaying, unloading: unloading,
                    wasPlaying: !!wasPlaying, t: st.t
                };
            } catch (e) { /* 忽略 */ }
            localStorage.setItem(RESUME_KEY, JSON.stringify(st));
            lastResumeSave = st.at;
        } catch (e) { /* 配额或隐私模式，忽略 */ }
    }

    function clearResume() {
        try { localStorage.removeItem(RESUME_KEY); } catch (e) { /* 忽略 */ }
    }

    /* 新页面启动时尝试恢复。返回是否恢复了曲目。 */
    function tryResume() {
        log('resume', '开始尝试续播', { sinceDcl: sinceDcl() });
        var raw = null;
        try { raw = localStorage.getItem(RESUME_KEY); } catch (e) { return false; }
        if (!raw) { log('resume', '没有存储的续播状态（这台浏览器没播过，或存过但被清）'); return false; }
        var st = null;
        try { st = JSON.parse(raw); } catch (e) { return false; }
        if (!st || !st.songId) return false;
        /* 太久的就不恢复了（比如隔了一天） */
        if (!st.at || Date.now() - st.at > 6 * 3600 * 1000) {
            log('resume', '续播状态过期', { ageMin: Math.round((Date.now() - (st.at || 0)) / 60000) });
            clearResume(); return false;
        }

        var song = lib.filter(function (s) { return s.id === st.songId; })[0];
        log('resume', '读到状态', st);
        if (!song) { log('resume', 'songId 已不存在', { songId: st.songId }); clearResume(); return false; }

        /* 先把队列装回原来的歌单 */
        syncPlaylist(st.playlistId || '');
        var qi = -1;
        for (var i = 0; i < queue.length; i++) if (queue[i].id === st.songId) { qi = i; break; }
        if (qi < 0) {
            syncPlaylist('');
            for (var j = 0; j < queue.length; j++) if (queue[j].id === st.songId) { qi = j; break; }
        }
        if (qi < 0) { log('resume', '队列里找不到这首歌', { songId: st.songId }); clearResume(); return false; }

        log('resume', '准备加载', { qi: qi, title: song.title, seek: st.t });

        /* 只摆状态，不预加载 audio —— 刷新后 blob 未必就绪，预加载会得到无效 src。
           真正的加载交给用户点击后的 tryPlayAgain（它内部会 loadTrack）。 */
        index = qi;
        var seekTo = st.t || 0;
        pendingSeek = seekTo;
        switchTitle(song.title || '未命名');
        applyCover(song.cover || '');
        root.style.setProperty('--pl-progress', audio && audio.duration ? String(seekTo / audio.duration) : '0');
        elCur.textContent = fmt(seekTo);
        if (playlist[qi] && playlist[qi].lrc) curCues = parseLrc(playlist[qi].lrc);
        renderLib();
        if (seekTo > 0.5) {
            var applySeek = function () {
                try {
                    if (audio && isFinite(audio.duration) && seekTo < audio.duration - 1) {
                        audio.currentTime = seekTo;
                    }
                } catch (e) { /* 忽略 */ }
            };
            /* audio 是 loadTrack 里新建的，挂一次性 loadedmetadata */
            setTimeout(function () {
                if (audio) {
                    if (audio.readyState >= 1) applySeek();
                    else audio.addEventListener('loadedmetadata', applySeek, { once: true });
                }
            }, 0);
        }

        /* 预取 blob：用户点播放键时就能同步拿到 URL，play() 在手势内 ⇒ 一次成功。
           直链歌也走这条：只查「已经下载过的缓存」，不联网（用户还没点播放）。 */
        if (!song.__objUrl) {
            try {
                dbGet(song.id).then(function (blob) {
                    if (!blob) { log('resume', '缓存里没有音频数据', { sinceDcl: sinceDcl() }); return; }
                    log('resume', 'blob 已读到', { sinceDcl: sinceDcl(), kb: Math.round(blob.size / 1024) });
                    /* 走引用池：切歌时不会把这里创建的 URL 释放掉（旧 bug 见 objUrlPool 那段） */
                    var url = song.__objUrl || adoptObjUrl(song, blob);
                    /* 提前把唯一的 audio 元素的 src 设好：设 src 不需要手势，play() 才需要 */
                    var a = ensureAudio();
                    if (!a.getAttribute('src')) {
                        a.src = url;
                        /* 这条路径不经过 loadTrack，所以要在这里自己把续播位置落下去 */
                        if (pendingSeek > 0.5) {
                            var seekTo2 = pendingSeek;
                            pendingSeek = 0;
                            var ap = function () {
                                try {
                                    if (isFinite(a.duration) && seekTo2 < a.duration - 1) {
                                        a.currentTime = seekTo2;
                                        log('resume', '续播进度已落回（预置）', { t: Math.round(seekTo2) });
                                    }
                                } catch (e) { /* 忽略 */ }
                            };
                            if (a.readyState >= 1) ap();
                            else a.addEventListener('loadedmetadata', ap, { once: true });
                        }
                        log('resume', '已预置 src', { title: song.title });
                    }
                });
            } catch (e) { /* 忽略 */ }
        }

        if (st.playing) {
            /* ★ 先试着直接续播：有些环境下（这个站点之前有过交互、MEI 较高）
               能直接播起来；被拒再退回「点播放键」。以前是一上来就要求用户点，
               所以看起来「从来不会自动续播」。 */
            setTimeout(function () {
                /* 用户在这 120ms 里已经按了暂停，就不能再自作主张播起来 */
                if (wantPlay || !playlist.length) return;
                if (!audio || !audio.getAttribute('src')) {
                    loadTrack(index, true);
                } else {
                    playAudio();
                }
                /* playAudio 被拒时它自己会 armOncePlay 设提示，这里只兜个底 */
                setTimeout(function () {
                    if (!isPlaying) armOncePlay('点播放键继续播放：' + (song.title || ''));
                }, 400);
            }, 120);
            log('resume', '尝试自动续播', { title: song.title, t: Math.round(seekTo) });
        } else {
            elSub.textContent = (qi + 1) + ' / ' + playlist.length + (song.artist ? ' · ' + song.artist : '');
            log('resume', '恢复上次曲目（未在播）', { title: song.title, t: Math.round(seekTo) });
        }
        return true;
    }
    function parseImportLine(raw) {
        var s = (raw || '').trim();
        if (!s) return null;

        // ① 网易云歌单
        var pl = /playlist\?id=(\d+)/.exec(s) || /playlist\/(\d+)/.exec(s);
        if (pl) return { kind: 'playlist', platform: 'netease', id: pl[1] };

        // ② 纯数字 ⇒ 网易云歌曲 ID
        if (/^\d{5,12}$/.test(s)) return { kind: 'song', platform: 'netease', id: s };

        // ③ 网易云单曲链接（含 #/song?id=）
        var sg = /music\.163\.com.*[?&#]id=(\d+)/.exec(s) || /music\.163\.com\/song\/(\d+)/.exec(s);
        if (sg) return { kind: 'song', platform: 'netease', id: sg[1] };

        // ④ 明确不支持的平台（拿不到音频）⇒ 告诉用户，别建成一条永远播不了的条目
        if (UNSUPPORTED_PLATFORMS.test(s)) return { kind: 'unsupported' };

        // ⑤ 其它平台的链接（酷狗 / 网易云以外的已支持平台）：能认出平台和 ID 就收
        var plat = detectPlatform(s);
        if (plat && plat.id && plat.key !== 'netease') {
            return { kind: 'song', platform: plat.key, id: plat.id };
        }

        // ⑥ 其它音频直链
        var u = normalizeUrl(s);
        if (u) return { kind: 'url', url: u };

        return { kind: 'bad' };
    }

    /* 网易云外链模板（播不了的歌会 error 4，所以标题里标一下来源便于识别） */
    function neteaseOuterUrl(id) {
        return 'https://music.163.com/song/media/outer/url?id=' + encodeURIComponent(id) + '.mp3';
    }

    /* 平台 + 平台内 ID → 库里要存的来源地址。
       返回空字符串表示这个平台拿不到可播放的音频（目前只剩网易云一个平台）。 */
    function sourceUrlFor(platform, id) {
        if (platform === 'netease') return neteaseOuterUrl(id);
        return '';
    }

    /* 把歌曲记录解析成「真正能下载的音频地址」。
       目前只有网易云：outer/url 本身就是 302 入口，直接下即可。 */
    function resolveAudioSource(t) {
        if (!t) return Promise.resolve('');
        return Promise.resolve(t.url || '');
    }

    /* ===================================================================
       outer/url 播不了时的兜底：直接问接口要真实 CDN 地址
       -------------------------------------------------------------------
       用户实测（截图）：同一个 ID 的 mp3，把这个外链
         https://music.163.com/song/media/outer/url?id=3424555553.mp3
       粘到浏览器地址栏，302 跳到
         https://m801.music.126.net/2026…/obj_….mp3
       浏览器能正常解析播放（时长 1:46 都读出来了），但在 <audio> 里却 error 4。

       差别不在 Referer（实测带不带都返回 200 + audio/mpeg），而在**页面 CSP**：
       洛谷的 default-src 白名单里没有 music.163.com 和 *.music.126.net，
       媒体元素发请求前就被拦（详见 downloadAudio 的注释）。

       所以这个函数现在的用途是：外链下不到内容时（比如没有免费版权），
       换一个真实 CDN 地址再试一次。

       所以两条一起做：
         · media 元素设 referrerPolicy='no-referrer'（见 ensureAudio）
         · 万一还是被拒，用 enhance/player/url 拿真实 CDN 地址重试一次，
           那个地址带签名、时效短，所以每次现取，不写进库
       =================================================================== */
    /* 取网易云登录态（主脚本注入的 window.__slNcmCookie），没有就返回空串。 */
    function ncmCookie() {
        try {
            if (typeof window.__slNcmCookie === 'function') return window.__slNcmCookie() || '';
        } catch (e) { /* 忽略 */ }
        return '';
    }

    function fetchEnhancedUrl(id) {
        return new Promise(function (resolve) {
            var gmx = getGMX();
            if (!gmx || !id) { resolve(''); return; }
            gmx({
                method: 'GET',
                /* ★ 不再拼 &cookie=：那个参数接口不认（实测 enhance 依旧 code 404/403）。
                   改成 anonymous:false，让请求带上浏览器里的 MUSIC_U。 */
                anonymous: false,
                url: 'https://music.163.com/api/song/enhance/player/url?ids=%5B' +
                     encodeURIComponent(id) + '%5D&br=320000',
                timeout: 10000,
                onload: function (res) {
                    try {
                        var j = JSON.parse(res.responseText);
                        var d = (j.data || [])[0] || {};
                        var u = d.url || '';
                        if (!u) {
                            log('media', 'enhance 没给地址', { id: id, code: d.code });
                            resolve('');
                            return;
                        }
                        /* 接口给的是 http://，洛谷是 https ⇒ 不改协议会被当混合内容拦掉 */
                        u = u.replace(/^http:\/\//i, 'https://');
                        log('media', 'enhance 拿到 CDN 直链', {
                            id: id, br: d.br, host: String(u).split('/')[2] || ''
                        });
                        resolve(u);
                    } catch (e) { resolve(''); }
                },
                onerror: function () { resolve(''); },
                ontimeout: function () { resolve(''); }
            });
        });
    }

    /* =======================================================================
       下载成 Blob 的实现（**当前未启用**，loadTrack 的 url 分支走的是直链直连）
       -----------------------------------------------------------------------
       实测证据（20261025.46 现场日志）：
         [media] 切歌 {"srcType":"url","src":"https://music.163.com/song/media/outer/url?id=…"}
         [error] 音频错误 {"code":4,"blocked":true,
                           "detail":"MEDIA_ELEMENT_ERROR: Media load rejected by URL safety check"}
       同一份日志里，能正常出声的都是 blob:（本地文件）。

       原因：洛谷在页面 HTML 里用 <meta http-equiv="Content-Security-Policy">
       设了 default-src，白名单只有 luogu 自家域名、aliyuncs、网易的几个静态资源域
       （nosdn/127/163yun/cstaticdun）、cloudflare 验证码，外加 blob:。
       media-src 没单独声明 ⇒ 回退到 default-src ⇒ 媒体请求在**发出之前**就被拦。
       （对照实验见 evidence/脚本与语料/test_csp_audio.mjs：同一地址，
        无 CSP 的页面能播到 3.28 秒，带这条 CSP 的页面 error 4。）

       所以可以改用 GM_xmlhttpRequest 取字节（扩展发起的请求不受页面 CSP 限制），
       转成 Blob 再交给 <audio>。顺带两个好处：
         · 同源 blob ⇒ 可以接 analyser，波形图是真的
         · 存进 IndexedDB ⇒ 再播同一首不用重新下载

       哪天不拦了（或者换成不带 CSP 的页面），把 loadTrack 的 url 分支接回
       resolveRemoteBlob 就能用，接口不用重写。
       ======================================================================= */
    function downloadAudio(url, onProgress) {
        return new Promise(function (resolve) {
            var gmx = getGMX();
            if (!gmx) { resolve(null); return; }
            var attempt = 0;
            var finishTimer = 0;
            var req = null;
            var settled = false;
            function done(v) {
                if (settled) return;
                settled = true;
                if (finishTimer) { clearTimeout(finishTimer); finishTimer = 0; }
                resolve(v);
            }
            /* 进度到 100% 只代表字节收完，onload 还要等响应体组装；
               那一段偶尔会挂住（用户实测「切歌再切回来就好」= 重试能成）。
               所以这里 8 秒没等到 onload 就 abort 并重下一次，第二次才放弃。 */
            function armFinishGuard() {
                if (finishTimer || settled) return;
                finishTimer = setTimeout(function () {
                    finishTimer = 0;
                    if (settled) return;
                    if (attempt < 2) {
                        log('media', '进度到 100% 但响应未结束，重试一次', {});
                        try { if (req && req.abort) req.abort(); } catch (e) { /* 忽略 */ }
                        startOnce();
                        return;
                    }
                    log('media', '进度到 100% 但响应未结束，放弃', {});
                    done(null);
                }, 8000);
            }
            function startOnce() {
                attempt++;
                req = gmx({
                    method: 'GET',
                    url: url,
                    responseType: 'arraybuffer',
                    timeout: 60000,
                    onprogress: function (e) {
                        if (onProgress && e && e.lengthComputable && e.total) {
                            var pctNow = Math.max(1, Math.round(e.loaded / e.total * 100));
                            onProgress(pctNow);
                            if (pctNow >= 100) armFinishGuard();
                        }
                    },
                    onload: function (res) {
                        try {
                            var buf = res.response;
                            if (!buf || !buf.byteLength) {
                                log('media', '下载到空内容', {
                                    status: res.status, type: typeof buf,
                                    url: String(url).slice(0, 60)
                                });
                                done(null);
                                return;
                            }
                            var m = /content-type:\s*([^\r\n;]+)/i.exec(res.responseHeaders || '');
                            var type = (m && m[1] ? m[1] : 'audio/mpeg').trim();
                            var looksAudio = buf.byteLength >= 1024 &&
                                (!type || /^audio\//i.test(type) || /^application\/octet-stream/i.test(type));
                            if (!looksAudio) {
                                log('media', '下载到的不是音频', {
                                    kb: Math.round(buf.byteLength / 1024),
                                    type: type, status: res.status,
                                    url: String(url).slice(0, 60)
                                });
                                done(null);
                                return;
                            }
                            /* ★ type 兜底成 audio/mpeg：网易云 CDN 有时回
                               application/octet-stream，原样塞进 Blob 会让 new Audio() 解不了
                               （浏览器直接开 URL 能播是因为它按内容嗅探，blob 不会）。 */
                            var blobType = /^audio\//i.test(type) ? type : 'audio/mpeg';
                            log('media', '下载完成', { kb: Math.round(buf.byteLength / 1024), type: type, blobType: blobType });
                            done(new Blob([buf], { type: blobType }));
                        } catch (e) {
                            log('error', '下载结果处理失败', { err: String(e && e.message || e) });
                            done(null);
                        }
                    },
                    onerror: function (res) {
                        log('error', '下载请求失败', {
                            status: res && res.status, url: String(url).slice(0, 60)
                        });
                        done(null);
                    },
                    ontimeout: function () {
                        log('error', '下载超时', { url: String(url).slice(0, 60) });
                        done(null);
                    },
                    onabort: function () { done(null); }
                });
            }
            startOnce();
        });
    }

    /* 拿到某首远程歌曲的 Blob：先看本地缓存，再解析出真正的音频地址下载。
       没有可用地址时（比如 QQ 音乐）直接返回 null，由调用方提示。 */
    /* onStage(stage)：'cache' = 读到了本地副本，'download' = 本地没有、要去下载。
       界面（tryFallbackToBlob）靠它把文案从「换用已下载的音频…」换成「正在获取音频…」。 */
    function resolveRemoteBlob(t, onProgress, onStage) {
        return dbGet(t.id).then(function (cached) {
            if (cached && cached.size) {
                if (cached.size < 1024) {
                    /* 太小的多半是旧版本存进来的错误页，当它不存在，重新下载 */
                    log('media', '缓存太小，丢弃重下', { kb: Math.round(cached.size / 1024) });
                    try { dbDel(t.id); } catch (e) { /* 忽略 */ }
                } else {
                    log('media', '命中已下载的音频', { kb: Math.round(cached.size / 1024) });
                    if (onStage) onStage('cache');
                    return cached;
                }
            }
            /* ★ 标记说 cached、盘上却没有（用户清过站点数据 / 浏览器回收了存储）。
               不清掉的话：loadTrack 会以为有本地副本 → dbGet 落空 → 退回直链 → 必被 CSP 拦，
               界面还会一直显示「换用已下载的音频…」，看着像卡住。 */
            if (t && t.cached) {
                log('media', '缓存标记失效，已清除', { title: t.title, id: t.id });
                t.cached = false;
                try { saveLib(); } catch (e) { /* 忽略 */ }
            }
            if (onStage) onStage('download');
            /* ★ 顺序反过来：先问 enhance 要 CDN 直链（有登录态时几乎必成），
               outer/url 只作为兜底。原来的顺序是外层失败一次再 enhance，
               每首歌都白下一次 105 KB 的错误页（日志里满屏「下载到的不是音频」）。 */
            var keep = function (b) {
                if (!b) return b;
                try { dbPut(t.id, b); } catch (e) { /* 忽略 */ }
                /* ★ 标记实时更新：下载成功就立刻把 cached 打开、unplayable 清掉，
                   别等下一次切歌/校验才刷新（用户看到的列表要跟实际一致）。 */
                try {
                    var dirty = false;
                    if (t.cached !== true) { t.cached = true; dirty = true; }
                    if (t.unplayable) { t.unplayable = false; dirty = true; }
                    if (dirty) { saveLib(); renderLib(); }
                } catch (e) { /* 忽略 */ }
                return b;
            };
            var wantEnhanced = (t.platform === 'netease' && t.platformId) ? fetchEnhancedUrl(t.platformId) : Promise.resolve('');
            return wantEnhanced.then(function (enh) { return enh || ''; }, function () { return ''; })
              .then(function (enh) {
                var primary = enh || resolveAudioSource(t);
                if (!primary) {
                    log('media', '这个平台拿不到音频地址', { platform: t.platform, id: t.platformId });
                    return null;
                }
                return downloadAudio(primary, onProgress).then(function (blob) {
                    if (blob) return keep(blob);
                    /* 主路径失败：换另一条（enhance 失败就回 outer/url，反之再去问 enhance） */
                    var alt = '';
                    if (enh) {
                        alt = resolveAudioSource(t);
                    } else if (t.platform === 'netease' && t.platformId) {
                        alt = '';
                    }
                    if (enh) {
                        /* 已经用过 enhance，换外层接口 */
                        if (!alt || alt === primary) return null;
                        return downloadAudio(alt, onProgress).then(keep);
                    }
                    return null;
                });
              });
        }).then(function (r) { return r || null; }, function () { return null; });
    }

    /* =======================================================================
       导入后就在后台把音频下好
       -----------------------------------------------------------------------
       下载既然免不了（见上面 CSP 那段），就别让用户在点播放那一刻等：
       导入完就串行下好存进 IndexedDB，之后点播放是缓存命中、立刻出声。
       串行是为了别一次开几十个连接。
       ======================================================================= */
    var prefetchQueue = [];
    var prefetching = false;

    function queuePrefetch(songs) {
        var n = 0;
        (songs || []).forEach(function (s) {
            if (!s || s.srcType !== 'url' || !s.url) return;
            if (prefetchQueue.indexOf(s) >= 0) return;
            prefetchQueue.push(s);
            n++;
        });
        if (n) {
            log('media', '音频缓存入队', { count: n, queue: prefetchQueue.length });
            pumpPrefetch();
        }
    }

    function pumpPrefetch() {
        if (prefetching) return;
        var next = null;
        while (prefetchQueue.length) {
            var cand = prefetchQueue.shift();
            if (lib.indexOf(cand) >= 0) { next = cand; break; }   // 跳过已被删掉的
        }
        if (!next) return;
        prefetching = true;
        next.__fetching = true;
        renderLib();
        resolveRemoteBlob(next, null).then(function (blob) {
            prefetching = false;
            next.__fetching = false;
            if (blob) {
                /* ★ 打标记（确认下载成功才打）：导入时先屯好，
                   播放时直链被拦就直接用这份，不用现下。 */
                next.cached = true;
                next.unplayable = false;
                saveLib();
                log('media', '后台缓存完成', { title: next.title, kb: Math.round(blob.size / 1024) });
                /* 顺带把歌词也拿了（不占队列，拉失败就算了） */
                if (next.platform === 'netease' && next.platformId && !next.lrc) {
                    fetchLyric(next.platformId).then(function (lrc) {
                        if (lrc) applyLyric(next, lrc);
                    });
                }
            } else {
                /* 抓不到音频（VIP / 无版权 / 平台拿不到地址）⇒ 打标签留在列表里，
                   播放时会被自动跳过。用户明确：导入阶段标出来给用户看即可。 */
                next.cached = false;
                next.unplayable = true;
                saveLib();
                log('media', '抓不到音频，已标记', { title: next.title, platform: next.platform });
            }
            renderLib();
            pumpPrefetch();
        });
    }

    /* =======================================================================
       校验整库的音频状态
       -----------------------------------------------------------------------
       逐首走一遍「到底能不能拿到音频」：
         · 本地文件：查 IndexedDB 里那份数据还在不在
         · 直链歌：走 resolveRemoteBlob（有缓存直接复用，没有就完整下一次）
       结果**双向同步**到标记上（用户明确要求）：
         · 之前标「不可用」但这次拿到了 ⇒ 把标记删掉
         · 之前能播但这次拿不到 ⇒ 补上标记
       串行执行，报告进度；校验期间播放器照常能用。
       ======================================================================= */
    var verifying = false;

    /* 真正试解码一次：把 blob 交给一个临时 <audio>，等 loadedmetadata，
       成功时返回时长（秒），失败返回 0。
       ★ 只返回「能/不能」不够：VIP 歌常常只给一段几十秒的试听，
       能解码但时长明显短于歌曲本身，那种也不能算「能播」。 */
    function probePlayable(blob) {
        return new Promise(function (resolve) {
            var url = '';
            var a = null;
            var done = false;
            function finish(dur) {
                if (done) return;
                done = true;
                try { if (a) { a.removeAttribute('src'); a.load(); } } catch (e) { /* 忽略 */ }
                if (url) { try { URL.revokeObjectURL(url); } catch (e) { /* 忽略 */ } }
                resolve(dur || 0);
            }
            try {
                url = URL.createObjectURL(blob);
                a = new Audio();
                a.preload = 'metadata';
                a.addEventListener('loadedmetadata', function () {
                    finish(isFinite(a.duration) && a.duration > 0.2 ? a.duration : 0);
                });
                a.addEventListener('error', function () { finish(0); });
                setTimeout(function () { finish(0); }, 8000);
                a.src = url;
            } catch (e) { finish(0); }
        });
    }

    function verifyLibrary() {
        if (verifying) { libImportHint.textContent = '正在校验，请稍等…'; return; }
        if (!lib.length) { libImportHint.textContent = '库里还没有歌'; return; }

        /* ★ 只校验「不可播放」+「版权受限」的：
           全量跑一遍要下几百首、十几分钟；而元数据就写着受限（fee 非 0/8）的
           基本注定失败，单独跑它们能确认到底是不是真的下架。 */
        var songs = lib.filter(function (s) {
            if (s.unplayable) return true;
            return typeof s.fee === 'number' && s.fee !== 0 && s.fee !== 8;
        });
        if (!songs.length) {
            libImportHint.innerHTML = '没有标记为「不可播放」的歌曲，无需校验';
            setTimeout(function () { libImportHint.textContent = ''; }, 3000);
            return;
        }
        var needDownload = songs.filter(function (s) {
            return s.srcType === 'url' && !s.cached;
        }).length;
        var msg = '要重新检查 ' + songs.length + ' 首「不可播放」的歌';
        if (needDownload) msg += '，其中 ' + needDownload + ' 首没有缓存，会完整下载一次';
        if (!confirm(msg + '。继续？')) return;

        verifying = true;
        /* 备份标记：整体失败时要还原，避免把整库废掉 */
        var markBackup = songs.map(function (s) {
            return { s: s, unplayable: !!s.unplayable, cached: !!s.cached };
        });
        var btn = document.getElementById('lib-verifybtn');
        btn.disabled = true;
        var i = 0, ok = 0, bad = 0, revived = 0, broken = 0;

        function step() {
            if (i >= songs.length) { finish(); return; }
            var s = songs[i];
            i++;
            libImportHint.innerHTML = '校验中 <b>' + i + ' / ' + songs.length + '</b>：' +
                (s.title || '未命名') + '　可用 ' + ok + ' · 不可用 ' + bad;

            var wasUnplayable = !!s.unplayable;
            var done = function (available) {
                if (available) {
                    s.cached = true;
                    if (wasUnplayable) revived++;      // 之前标着不可用，这次能拿到
                    s.unplayable = false;
                    ok++;
                } else {
                    s.cached = false;
                    if (!wasUnplayable) broken++;      // 之前没标，这次发现不可用
                    s.unplayable = true;
                    bad++;
                }
                /* ★ 列表每首都重绘（标记要实时跟手），落盘仍按 8 首一次省开销 */
                try { renderLib(); } catch (e) { /* 忽略 */ }
                if (i % 8 === 0) { saveLib(); }
                setTimeout(step, 0);                   // 让出主线程，界面不卡
            };

            /* 解码成功还不算完：如果只有几十秒、明显短于歌曲本身，那是 VIP 试听片段 */
            var judge = function (dur) {
                if (!dur) { done(false); return; }
                if (s.duration > 30 && dur < s.duration * 0.7) {
                    log('media', '只有试听片段，判为不可用', {
                        title: s.title, probe: Math.round(dur), expect: Math.round(s.duration)
                    });
                    done(false);
                    return;
                }
                done(true);
            };

            if (s.srcType === 'file') {
                dbGet(s.id).then(function (blob) {
                    if (!blob || blob.size < 1024) { done(false); return; }
                    probePlayable(blob).then(judge);
                }, function () { done(false); });
            } else if (s.srcType === 'url') {
                /* ★ 单首加超时：某首的下载/enhance 挂住时，串行队列会整个停摆
                   （用户实测「卡在 56 / 123」）。25 秒拿不到就当这首失败，继续下一首。 */
                withTimeout(resolveRemoteBlob(s, null), 25000, 'verify:' + (s.title || s.id)).then(function (blob) {
                    if (!blob || blob.size < 1024) { done(false); return; }
                    probePlayable(blob).then(judge);
                }, function () {
                    log('lib', '校验单首超时，跳过', { title: s.title, id: s.id });
                    done(false);
                });
            } else {
                done(false);
            }
        }

        function finish() {
            verifying = false;
            btn.disabled = false;
            /* ★ 一首都没成功 ⇒ 基本不是歌的问题，是网络 / 接口整体不通。
               这时**不要**把标记写下去，否则 isPlayable 会把整库筛空。
               ★ 但「只校验 1~2 首」时全失败是正常的（那几首本来就下架），
               不能因此把标记还原 —— 门槛设成 3 首。 */
            if (ok === 0 && bad >= 3) {
                markBackup.forEach(function (b) {
                    b.s.unplayable = b.unplayable;
                    b.s.cached = b.cached;
                });
                saveLib();
                renderLib();
                libImportHint.innerHTML = '校验全部失败（' + bad + ' 首），判断是网络或网易云接口不通，' +
                    '<b>已恢复原有标记</b>，没有改动歌曲库。';
                log('lib', '校验整体失败，已还原标记', { total: songs.length, bad: bad });
                return;
            }
            saveLib();
            renderLib();
            var out = '校验完成：可用 <b>' + ok + '</b> 首';
            if (bad) out += '，不可用 <b>' + bad + '</b> 首（列表里已标 ⚠）';
            var notes = [];
            if (revived) notes.push(revived + ' 首原来标着不可用，现在可以了，标记已清掉');
            if (broken) notes.push(broken + ' 首这次发现拿不到音频，已补上标记');
            if (needDownload) notes.push('顺带尝试为 ' + needDownload + ' 首没有缓存的歌补下音频');
            if (notes.length) out += '<br>' + notes.join('；');
            libImportHint.innerHTML = out;
            log('lib', '校验完成', { total: songs.length, ok: ok, bad: bad, revived: revived, broken: broken });
        }

        /* ★ 正式逐首校验之前，先把网易云的版权信息（fee）批量补一遍。
           song/detail 一次能查 100 个 ID，比逐首点 ✎ 快得多；
           旧数据里 fee 是空的，靠这一步才能把 VIP 歌标成「版权受限」
           并让它们退出切歌 / 随机的范围。 */
        var metaIds = [];
        songs.forEach(function (s) {
            if (s.platform === 'netease' && s.platformId) metaIds.push(s.platformId);
        });
        libImportHint.innerHTML = '正在补全版权信息（' + metaIds.length + ' 首）…';
        (metaIds.length ? fetchSongDetails(metaIds) : Promise.resolve({})).then(function (map) {
            var filled = 0, metaUpdated = 0;
            songs.forEach(function (s) {
                var d = s.platformId ? map[String(s.platformId)] : null;
                if (!d) return;
                if (typeof d.fee === 'number' && s.fee !== d.fee) { s.fee = d.fee; filled++; }
                /* ★ 顺带把缺的元数据补上（用户要求校验时同步更新）。
                   只填**空着的**字段：用户手改过的标题 / 封面不能被回滚。 */
                var changed = false;
                var al = d.al || d.album || {};
                var ar = d.ar || d.artists || [];
                if (!s.artist) {
                    var artist = ar.map(function (a) { return a.name; }).filter(Boolean).join(' / ');
                    if (artist) { s.artist = artist; changed = true; }
                }
                if (!s.album && al.name) { s.album = al.name; changed = true; }
                if (!s.cover && (al.picUrl || al.blurPicUrl)) {
                    s.cover = al.picUrl || al.blurPicUrl; changed = true;
                }
                var dur = d.dt || d.duration || 0;
                if (!s.duration && dur) { s.duration = dur / 1000; changed = true; }
                /* 标题还是「网易云 123」这种临时名，才换成真名 */
                if (d.name && /^(网易云|酷狗)\s*\d+$/.test(s.title || '')) {
                    s.title = d.name; changed = true;
                }
                if (changed) metaUpdated++;
            });
            if (filled) log('lib', '校验时补全版权信息', { count: filled });
            if (metaUpdated) log('lib', '校验时补全元数据', { count: metaUpdated });
            saveLib();
            renderLib();
            /* 再补歌词，最后才逐首校验 */
            fetchMissingLyrics(songs).then(function () {
                saveLib();
                renderLib();
                step();
            });
        });
    }

    /* 批量补歌词：接口只有单首的，所以并发 4 个跑。
       只处理「网易云 + 还没歌词」的，拉不到就算了（列表里会显示暂无歌词）。 */
    function fetchMissingLyrics(songs) {
        var todo = (songs || []).filter(function (s) {
            return s.platform === 'netease' && s.platformId && !s.lrc;
        });
        if (!todo.length) return Promise.resolve(0);
        var next = 0, running = 0, got = 0;
        return new Promise(function (resolve) {
            function pump() {
                while (running < 4 && next < todo.length) {
                    (function (song) {
                        running++;
                        libImportHint.innerHTML = '正在获取歌词 ' + (next + 1) + ' / ' + todo.length + '…';
                        fetchLyric(song.platformId).then(function (lrc) {
                            if (lrc) { song.lrc = lrc; got++; }
                            running--;
                            if (next >= todo.length && running === 0) {
                                log('lib', '校验时补歌词', { tried: todo.length, got: got });
                                resolve(got);
                            } else {
                                pump();
                            }
                        });
                    })(todo[next++]);
                }
                if (next >= todo.length && running === 0) resolve(got);
            }
            pump();
        });
    }

    /* =======================================================================
       网易云歌词
       -----------------------------------------------------------------------
       歌词接口只有单首的（没有批量），所以策略是：
         · 导入 / 预取完一首，顺带拉它的歌词
         · 切到某首时发现还没歌词，再拉一次（兜底）
       拿到就存进歌曲的 lrc 字段，parseLrc 按时间戳解析（本来就支持）。
       ======================================================================= */
    function fetchLyric(id) {
        return new Promise(function (resolve) {
            var gmx = getGMX();
            if (!gmx || !id) { resolve(''); return; }
            gmx({
                method: 'GET',
                url: 'https://music.163.com/api/song/lyric?os=pc&id=' +
                     encodeURIComponent(id) + '&lv=-1&kv=-1&tv=-1',
                timeout: 10000,
                onload: function (res) {
                    try {
                        var j = JSON.parse(res.responseText);
                        var lrc = (j.lrc && j.lrc.lyric) || '';
                        /* 纯音乐/没版权时接口会给空，或者只剩时间戳没有正文 */
                        if (!lrc || lrc.replace(/\[[^\]]*\]/g, '').trim() === '') {
                            log('media', '这首歌没有歌词', { id: id });
                            resolve('');
                            return;
                        }
                        log('media', '拿到歌词', { id: id, lines: lrc.split('\n').length });
                        resolve(lrc);
                    } catch (e) { resolve(''); }
                },
                onerror: function () { resolve(''); },
                ontimeout: function () { resolve(''); }
            });
        });
    }

    /* 拿到歌词后写回库里；如果正好是当前这首，顺手把字幕刷出来 */
    function applyLyric(song, lrc) {
        if (!song || !lrc) return;
        song.lrc = lrc;
        saveLib();
        if (playlist[index] && playlist[index].id === song.id) {
            curCues = parseLrc(lrc);
            lastSub = null;
            updateSubtitle();
        }
        renderLib();
    }

    /* 批量导入，返回 {added, playlists, bad, newSongs} */
    function importLines(text) {
        var lines = String(text || '').split(/\r?\n/);
        var added = 0, playlists = [], bad = 0, dup = 0, newSongs = [], unsupported = 0;
        for (var i = 0; i < lines.length; i++) {
            var it = parseImportLine(lines[i]);
            if (!it) continue;
            if (it.kind === 'bad') { bad++; continue; }
            if (it.kind === 'unsupported') { unsupported++; continue; }
            if (it.kind === 'playlist') { playlists.push(it); continue; }

            var itPlatform = (it.kind === 'song') ? it.platform : (detectPlatform(it.url || '') || {}).key || '';
            /* 按平台生成要存进库的来源地址；空串说明这个平台暂时拿不到音频 */
            var u = (it.kind === 'song') ? sourceUrlFor(it.platform, it.id) : it.url;
            if (!u) { unsupported = (unsupported || 0) + 1; continue; }

            /* 去重两档：
               ① URL 完全一样 ⇒ 直接跳过
               ② 标题一样（trim/不区分大小写）⇒ 用新数据覆盖旧条目，不新增。
                  用 ID 导入时标题还是临时的「网易云 123」，这时不会误判；
                  补全成真名之后如果再导入同一首，就会走到这一条。 */
            var sameUrl = lib.filter(function (x) { return x.srcType === 'url' && x.url === u; }).length;
            if (sameUrl) { dup++; continue; }

            var plat = detectPlatform(u);
            var guessTitle = (it.kind === 'song')
                ? (platformName(it.platform) + ' ' + it.id)
                : (function () { try { return decodeURIComponent(u.split('/').pop().split('?')[0].replace(/\.[^.]+$/, '')); } catch (e) { return '未命名'; } })();

            var candidate = {
                id: uid(),
                title: guessTitle,
                artist: '',
                album: '',
                cover: '',
                platform: it.kind === 'song' ? it.platform : (plat ? plat.key : ''),
                platformId: it.kind === 'song' ? it.id : (plat ? plat.id : ''),
                srcType: 'url',
                url: u,
                fileName: '',
                lrc: '',
                duration: 0,
                playlistId: ''
            };

            /* 标题已存在 ⇒ 覆盖旧的（替换成新的），不再新增 */
            var replaced = replaceByTitle(candidate);
            if (replaced) { dup++; continue; }

            lib.push(candidate);
            /* 用 ID 导入的（临时名）需要之后补全真实信息 */
            if (it.kind === 'song') newSongs.push(candidate);
            added++;
        }
        if (added) { saveLib(); syncPlaylist(); renderLib(); }
        return { added: added, playlists: playlists, bad: bad, dup: dup, unsupported: unsupported, newSongs: newSongs };
    }

    /* 解析歌单：有 GM_xmlhttpRequest 才做得到（独立 HTML 里 CORS 会拦） */
    try { if (typeof window !== 'undefined') window.__slImportPlaylist = importPlaylist; } catch (e) { /* 忽略 */ }

    function importPlaylist(pl) {
        return new Promise(function (resolve) {
            var gmx = getGMX();
            if (!gmx) { resolve({ needGM: true, added: 0 }); return; }
            gmx({
                method: 'GET',
                url: 'https://music.163.com/api/v6/playlist/detail?id=' + encodeURIComponent(pl.id),
                timeout: 12000,
                onload: function (res) {
                    try {
                        var j = JSON.parse(res.responseText);
                        var pj = j.playlist || {};
                        var tracks = pj.tracks || [];
                        /* ★★ 关键：tracks 只有**前 10 首**（网易云接口的限制），
                           trackIds 才是完整列表。所以以 trackIds 为准建条目，
                           tracks 只用来给前 10 首省一次请求。 */
                        var trackIds = (pj.trackIds || []).map(function (x) {
                            return String(x && (x.id !== undefined ? x.id : x));
                        }).filter(function (s) { return /^\d+$/.test(s); });
                        /* 建一个歌单文件夹（已有同 ID 的复用） */
                        var fol = pls.filter(function (x) {
                            return x.platform === 'netease' && x.platformId === String(pl.id);
                        })[0];
                        if (!fol) {
                            fol = {
                                id: 'pl_' + uid(),
                                name: pj.name || ('歌单 ' + pl.id),
                                cover: pj.coverImgUrl || '',
                                platform: 'netease',
                                platformId: String(pl.id),
                                mode: 'order',
                                songIds: []
                            };
                            pls.push(fol);
                        }

                        /* 已知的详情（tracks 里那 10 首，字段是 artists/album/duration） */
                        var known = {};
                        tracks.forEach(function (t) {
                            if (t && t.id) known[String(t.id)] = t;
                        });
                        /* trackIds 为空（个别接口变体）就退回用 tracks */
                        var allIds = trackIds.length ? trackIds : Object.keys(known);

                        var added = 0, pending = [];
                        allIds.forEach(function (sid2) {
                            var u = neteaseOuterUrl(sid2);
                            /* ① 同一歌单里已经有「同平台 + 同 ID」的歌 ⇒ 跳过。
                                  ★ 必须平台和 ID 都一样才算重复：不同平台可能收录同一首歌
                                    （网易云有、酷狗也有），那是两条独立来源，不能合并。 */
                            var dupInFolder = fol.songIds.some(function (x) {
                                var o = lib.filter(function (y) { return y.id === x; })[0];
                                if (!o || !o.platformId) return false;
                                return o.platform === (fol.platform || 'netease') &&
                                       String(o.platformId) === String(sid2);
                            });
                            if (dupInFolder) return;
                            /* ② 歌本体已经存在（任何歌单里都行）⇒ 不新建，只把这个歌单引用过去。
                                  歌曲库是统一的，歌单只存 songIds 引用。 */
                            var exist = lib.filter(function (x) { return x.url === u; })[0];
                            if (exist) {
                                if (fol.songIds.indexOf(exist.id) < 0) fol.songIds.push(exist.id);
                                return;
                            }
                            var t = known[sid2];
                            var al = t ? (t.al || t.album || {}) : {};
                            var ar = t ? (t.ar || t.artists || []) : [];
                            var sid = uid();
                            var candidate = {
                                id: sid,
                                /* 没有详情就先给临时名，下面批量补全 */
                                title: t ? (t.name || ('网易云 ' + sid2)) : ('网易云 ' + sid2),
                                artist: ar.map(function (a) { return a.name; }).filter(Boolean).join(' / '),
                                album: al.name || '',
                                cover: al.picUrl || al.blurPicUrl || '',
                                platform: 'netease',
                                platformId: sid2,
                                srcType: 'url',
                                url: u,
                                fileName: '',
                                lrc: '',
                                duration: (t && (t.dt || t.duration) || 0) / 1000,
                                playlistId: fol.id
                            };
                            /* 标题已存在 ⇒ 覆盖旧的，不再新增（避免同一首歌出现两条） */
                            var replaced = replaceByTitle(candidate);
                            if (replaced) {
                                if (fol.songIds.indexOf(replaced.id) < 0) fol.songIds.push(replaced.id);
                                if (!t && replaced.platformId) pending.push({ song: replaced, pid: sid2 });
                                return;
                            }
                            lib.push(candidate);
                            if (!t) pending.push({ song: candidate, pid: sid2 });
                            if (t && typeof t.fee === 'number') candidate.fee = t.fee;
                            fol.songIds.push(sid);
                            added++;
                        });

                        saveLib();
                        syncPlaylist();
                        renderLib();

                        var total = allIds.length;

                        /* 批量补全剩下的（一次 100 个） */
                        function finish() {
                            dedupeByIdentity();
                            saveLib();
                            syncPlaylist();
                            renderLib();
                            resolve({
                                needGM: false, added: added, total: total,
                                name: fol.name, folderId: fol.id,
                                songs: fol.songIds.map(function (id) {
                                    return lib.filter(function (x) { return x.id === id; })[0];
                                }).filter(Boolean)
                            });
                        }
                        if (!pending.length) { finish(); return; }
                        pending.forEach(function (p) { p.song.__loading = true; });
                        renderLib();
                        fetchSongDetails(pending.map(function (p) { return p.pid; })).then(function (map) {
                            pending.forEach(function (p) {
                                var s = map[p.pid];
                                p.song.__loading = false;
                                if (!s) return;
                                var al = s.al || s.album || {};
                                var ar = s.ar || s.artists || [];
                                if (typeof s.fee === 'number') p.song.fee = s.fee;
                                if (s.name) p.song.title = s.name;
                                p.song.artist = ar.map(function (a) { return a.name; }).filter(Boolean).join(' / ');
                                p.song.album = al.name || '';
                                p.song.cover = al.picUrl || al.blurPicUrl || '';
                                var dur = s.dt || s.duration || 0;
                                if (dur) p.song.duration = dur / 1000;
                            });
                            finish();
                        });
                    } catch (e) { resolve({ needGM: false, added: 0, error: true }); }
                },
                onerror: function () { resolve({ needGM: false, added: 0, error: true }); },
                ontimeout: function () { resolve({ needGM: false, added: 0, error: true }); }
            });
        });
    }

    /* 直链导入（单条，保留给旧调用点） */
    function normalizeUrl(raw) {
        var u = (raw || '').trim();
        if (!u) return '';
        if (/^(https?|blob|data|file):/i.test(u)) return u;          // 已有协议
        if (/^\/\//.test(u)) return 'https:' + u;                     // 协议相对
        if (/^[\w.-]+\.[a-z]{2,}(?::\d+)?\//i.test(u)) return 'https://' + u;   // 主机名 + 路径
        return '';
    }
    function addUrl(url) {
        var u = normalizeUrl(url);
        if (!u) return false;
        // 已经在库里就跳到那首，别重复加
        var exist = lib.filter(function (s) { return s.srcType === 'url' && s.url === u; })[0];
        if (exist) {
            var at = lib.indexOf(exist);
            syncPlaylist();
            loadTrack(at, true);
            return true;
        }
        var id = uid();
        var guess = '';
        try { guess = decodeURIComponent(u.split('/').pop().split('?')[0].replace(/\.[^.]+$/, '')); } catch (e) { guess = ''; }
        var plat = detectPlatform(u);
        lib.push({
            id: id,
            title: guess || '未命名',
            artist: '',
            album: '',
            cover: '',
            platform: plat ? plat.key : '',
            platformId: plat ? plat.id : '',
            srcType: 'url',
            url: u,
            fileName: '',
            lrc: '',
            duration: 0
        });
        // 有空位就顺手试着拉一次平台信息（注入洛谷后才真的能拿到）
        var added = lib[lib.length - 1];
        if (plat && plat.id) {
            fetchPlatformMeta(plat.key, plat.id).then(function (meta) {
                if (!meta) return;
                if (meta.title) added.title = meta.title;
                if (meta.artist) added.artist = meta.artist;
                if (meta.album) added.album = meta.album;
                if (meta.cover) added.cover = meta.cover;
                if (meta.duration) added.duration = meta.duration;
                saveLib();
                syncPlaylist();
                renderLib();
            });
        }
        saveLib();
        syncPlaylist();
        renderLib();
        queuePrefetch([added]);      // 后台下好并打标记
        return true;
    }

    function fmt(s) {
        if (!isFinite(s) || s < 0) s = 0;
        var m = Math.floor(s / 60), r = Math.floor(s % 60);
        return m + ':' + (r < 10 ? '0' : '') + r;
    }

    /* ---------- 音频 ----------
       ★ 结构照 APlayer：**全局只有一个 <audio> 元素，建一次，切歌只换 src。**

       为什么不再每次切歌 new 一个元素：
         ① `createMediaElementSource()` 是不可逆的 —— 对某个元素调用过，它的声音就
            只能从 AudioContext 出去。重建元素就得重建音频图，而异步加载完才接线时
            AudioContext 还是 suspended：声音被送进一个挂起的图里，元素看起来在播、
            进度不走、`audio.paused` 却是 false，于是点播放键反而走了暂停分支
            （用户反馈「点播放键点不动」就是这个）。
         ② 元素复用 ⇒ `createMediaElementSource` 只调一次、永远有效，频谱和声音不会
            互相打架，也不会累积 AudioContext（浏览器同时存在的上限约 6 个）。
         ③ 切歌只改 src，浏览器自己 abort 上一首，不用手工 pause / 清 src。

       接线时机：只在**用户点击的手势里**接（toggle 开头调 prepareAudio）。
       手势内创建/恢复 AudioContext 才会立刻 running；接不上就干脆不接，裸播保证出声。 */
    var audioWired = false;   // 频谱是否已接入（不可逆，只接一次）
    var isPlaying = false;    // 自己维护的播放状态，不信 audio.paused
    /* 播放意图（对应 APlayer 的 this.paused，取反）：
       用户想不想听。所有切歌路径只负责设它，真正 play 由 playAudio / loadedmetadata 统一执行。 */
    var wantPlay = false;

    function ensureAudio() {
        if (audio) return audio;
        var a = document.createElement('audio');
        a.preload = 'auto';      // 与 APlayer 一致：尽量把数据提前缓冲下来
        a.volume = 0.8;          // 音量条已移除，用系统音量调大小
        try { a.referrerPolicy = 'no-referrer'; } catch (e) { /* 老内核不认这个属性 */ }

        a.addEventListener('timeupdate', function () {
            var p = a.duration ? a.currentTime / a.duration : 0;
            root.style.setProperty('--pl-progress', String(p));
            elCur.textContent = fmt(a.currentTime);
            updateSubtitle();
            if (Date.now() - lastResumeSave > 3000) saveResume();
            broadcastProgress();
        });
        a.addEventListener('loadedmetadata', function () {
            elDur.textContent = fmt(a.duration);
            /* 按意图恢复：换源（含兜底换成 blob）之后，如果用户本来想听就继续播。
               这一条对应 APlayer 的 `if (!this.paused) this.audio.play()`。 */
            if (wantPlay && a.paused) {
                try { a.play().catch(function () {}); } catch (e) { /* 忽略 */ }
            }
            var cur = lib.filter(function (s) { return s.id === (playlist[index] && playlist[index].id); })[0];
            if (cur && isFinite(a.duration) && Math.abs((cur.duration || 0) - a.duration) > 1) {
                cur.duration = a.duration;
                saveLib();
            }
            updateSubtitle();
        });
        a.addEventListener('ended', onEnded);
        a.__bomToken = 0;   // 还没切过歌，和初始的 loadToken 对齐
        /* ★ 只要真的开始播了，就把副标题恢复成「n / 总数 · 歌手」。
           之前各种提示（"播不了…"、"正在获取音频 100%"）是过程状态，播放一旦成功
           就该消失 —— 否则会出现「正在播、底下却写着播不了」。 */
        a.addEventListener('play', function () {
            syncPlaying(true);
            restoreSubTitle();
            wantPlay = true;      // 又播起来了
            /* 真的播起来了：连续失败的账清零，并且取消掉还没执行的自动跳过 */
            cancelPendingSkip();
            autoSkipCount = 0;
            lastAutoSkipSong = '';
            recentFailed = {};
        });
        a.addEventListener('pause', function () {
            /* ★ 先记意图、先落盘，再做 UI。
               反过来做的话，syncPlaying 里任何一个子调用抛错都会把后面这步截断，
               结果就是「暂停了但状态还写着在播」，下次进页面照样自动播。 */
            if (!unloading) {
                /* 意图由调用方（playAudio / toggle）维护，这里只落盘。 */
                saveResume();
            }
            syncPlaying(false);
        });
        a.addEventListener('error', function () {
            /* 主动清 src（删歌 / 停止）时也会冒一个 error，别报给用户 */
            if (!a.getAttribute('src')) return;
            var code = a.error ? a.error.code : 0;
            /* ★ 切歌时浏览器会 abort 上一首，这会触发一次 error(code 1)。
               那不是故障 —— 以前没挡掉，结果刚切到的这首被判成「播不了」直接跳过
               （用户反馈「他跳过了能播的」）。code 1 直接忽略；
               再用 token 挡掉上一首迟到的 error。 */
            if (code === 1) return;
            if (a.__bomToken !== loadToken) return;
            var map = {
                1: '加载被中断',
                2: '网络错误（链接打不开）',
                3: '解码失败（可能不是音频）',
                4: '格式不支持或链接无效'
            };
            /* 浏览器对「被 CSP 拦掉」给的原文是
               "MEDIA_ELEMENT_ERROR: Media load rejected by URL safety check"，
               跟真正的格式错误混在一个 code 里，所以单独判一下。 */
            var detail = (a.error && a.error.message) || '';
            var blocked = /URL safety check|Content Security Policy/i.test(detail);
            log('error', '音频错误', {
                code: code, msg: map[code] || '未知', blocked: blocked,
                detail: detail.slice(0, 120),
                src: String(a.currentSrc || a.src || '').slice(0, 80)
            });
            /* 直链播不了 ⇒ 改用本地副本（已缓存的直接用，没有就下载）。 */
            var isBlob = /^blob:/i.test(a.getAttribute('src') || '');
            if (!isBlob && (blocked || code === 2 || code === 4)) {
                tryFallbackToBlob();
                return;
            }
            /* 到这儿说明连兜底都没得兜了：blob 损坏 / 解码失败 / 数据缺失。
               用户明确要求「播放时自动跳过」—— 所以复位 UI、记下标记、跳下一首，
               不能停在原地只显示一行「播不了」。 */
            syncPlaying(false);
            var note = null;
            var tr = playlist[index];
            if (tr) note = lib.filter(function (s) { return s.id === tr.id; })[0] || null;
            if (note) {
                note.unplayable = true;
                /* 坏的是本地副本（blob）⇒ 丢掉它并标成过期，
                   下次播到这首歌会重新下载，而不是一直拿着坏数据反复失败。 */
                if (isBlob) {
                    note.__stale = true;
                    try { dbDel(note.id); } catch (e) { /* 忽略 */ }
                    releaseObjUrl(note);
                    note.cached = false;
                }
                saveLib();
                renderLib();
            }
            elSub.textContent = blocked
                ? '被页面 CSP 拦住了，自动跳过…'
                : '这首播不了（' + (map[code] || '未知错误') + '），自动跳过…';
            autoNext(map[code] || '未知错误');
        });

        audio = a;
        return a;
    }

    /* 把音频图接起来（只成功一次）。必须由用户手势触发，否则 context 起不来。 */
    function attachAnalyserOnce() {
        if (audioWired || !audio) return;
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) { audioWired = true; return; }
        try {
            if (!actx || actx.state === 'closed') actx = new AC();
            if (actx.state === 'suspended') {
                var r = actx.resume();
                if (r && r.catch) r.catch(function () {});
            }
            if (actx.state !== 'running') {
                /* 没起来就别接：接了等于把声音送进一个挂起的图，还会让 paused 状态失真。
                   放弃频谱、保证出声，而且只放弃这一次（再看下一句注释）。 */
                log('audio', 'AudioContext 没 running，本次不接频谱', { state: actx.state });
                audioWired = true;
                return;
            }
            if (mediaSource) { try { mediaSource.disconnect(); } catch (e) { /* 忽略 */ } }
            mediaSource = actx.createMediaElementSource(audio);   // ★ 全生命周期只此一次
            analyser = actx.createAnalyser();
            analyser.fftSize = 64;
            analyser.smoothingTimeConstant = 0.72;
            mediaSource.connect(analyser);
            analyser.connect(actx.destination);                   // ★ 不接这个就没声音
            freqData = new Uint8Array(analyser.frequencyBinCount);
            audioWired = true;
            log('audio', '频谱已接入', { state: actx.state });
        } catch (e) {
            analyser = null; freqData = null; mediaSource = null;
            audioWired = true;                                    // 接不上就永远裸播
            log('error', '频谱接入失败，改为裸播', { err: String(e && e.message || e) });
        }
    }

    /* =======================================================================
       直链播不了时的兜底：换成本地副本
       -----------------------------------------------------------------------
       导入时已经在后台下载并打了 cached 标记，正常情况这里直接命中、几乎没等待；
       没下过的才现下。每首歌只兜一次（fallbackFor），失败就明确报错，不循环。
       ======================================================================= */
    /* =======================================================================
       播放时自动跳过拿不到音频的歌
       -----------------------------------------------------------------------
       导入阶段已经把抓不到的打上 ⚠ 标签留在列表里（用户要求保留、能看见）；
       真播到它们时不该卡在原地，直接跳下一首。
       加连续失败上限，避免整张歌单都不可用时无限狂跳。
       ======================================================================= */
    var autoSkipCount = 0;
    var AUTO_SKIP_MAX = 8;
    /* 上一次自动跳过是因为哪首歌。★ 以前这里用「1 秒内只处理一次」的时间防抖，
       本意是挡掉 error 事件和 play() 拒绝的成对触发；但它同时把「连续几首都播不了」
       的正常跳过也挡住了 —— 每 0.5 秒跳一次，第二次落在 1 秒内就被吞掉，于是
       「播完自动切到不能播的歌时不会跳过」（用户反馈）。改成按歌 id 判重。 */
    var lastAutoSkipSong = '';
    /* 最近失败过的歌 id。随机模式必须避开它们，否则「自动跳过」会在那几首
       播不了的歌之间随机来回跳（用户反馈的「随机模式下还是会乱跳」）。 */
    var recentFailed = {};
    /* 待执行的自动跳过定时器（兜底成功时要能取消） */
    var pendingSkipTimer = 0;

    function autoNext(why) {
        var failing = playlist[index];
        var failingId = failing ? failing.id : '';
        /* 同一首歌只跳一次：error 和 play 拒绝成对出现时不会连跳两首；
           换到下一首（id 不同）就允许继续跳。 */
        if (failingId && failingId === lastAutoSkipSong) return;
        lastAutoSkipSong = failingId;

        if (playlist.length <= 1) return;          // 只有一首，跳了也没意义
        if (autoSkipCount >= AUTO_SKIP_MAX) {
            autoSkipCount = 0;
            elSub.textContent = '连续 ' + AUTO_SKIP_MAX + ' 首都拿不到音频，先停下';
            log('media', '连续失败过多，停止自动跳过', { count: AUTO_SKIP_MAX });
            return;
        }
        autoSkipCount++;
        if (failing) recentFailed[failing.id] = true;   // 随机时避开它
        log('media', '自动跳过', {
            why: why, count: autoSkipCount, title: trackTitle(failing)
        });
        elSub.textContent = '这首播不了，自动跳过…';
        /* 定时器存起来：这期间兜底若成功（切到本地副本）必须能取消，
           否则会出现「明明已经播起来了、400ms 后又跳走」。 */
        cancelPendingSkip();
        pendingSkipTimer = setTimeout(function () {
            pendingSkipTimer = 0;
            next('自动跳过');
        }, 400);
    }

    /* 取消还没执行的自动跳过 */
    function cancelPendingSkip() {
        if (pendingSkipTimer) {
            clearTimeout(pendingSkipTimer);
            pendingSkipTimer = 0;
        }
    }

    /* 这首歌「能不能播」的判定。切歌、点歌、自动轮播、随机一律只看这个标记
       （用户要求：所有切歌/播歌都在「能播」的范围内进行，别把时间浪费在已知播不了的歌上）。 */
    function isPlayable(s) {
        if (!s) return false;
        if (s.unplayable) return false;
        if (typeof s.fee === 'number' && s.fee !== 0 && s.fee !== 8) return false;
        return true;
    }

    /* 从 from 往后（dir=1）/往前（dir=-1）找第一首能播的。
       allowWrap=false 时到队尾就放弃（顺序模式），true 时循环（列表循环）。 */
    function findPlayableFrom(from, dir, allowWrap) {
        var n = playlist.length;
        if (!n) return -1;
        for (var step = 1; step <= n - 1; step++) {
            var i = from + dir * step;
            if (allowWrap) i = ((i % n) + n) % n;
            else if (i < 0 || i >= n) return -1;
            if (isPlayable(playlist[i])) return i;
        }
        return -1;
    }

    var fallbackFor = '';
    /* 每次切歌递增；error / play 的迟到回调靠它判断「还是不是这一首」 */
    var loadToken = 0;

    function tryFallbackToBlob() {
        var t = playlist[index];
        var song = t ? (lib.filter(function (s) { return s.id === t.id; })[0] || null) : null;
        if (!song || song.srcType !== 'url' || !song.url) return;
        if (fallbackFor === song.id) return;
        fallbackFor = song.id;
        var cached = !!song.cached;
        /* 注：以前这里对「被标记过」的歌会清缓存重试一次。现在切歌/点歌都只在
           「能播」的标记里进行，被标记的歌根本播不到，这段就没用了，删掉。
           想重新验证整库的可用性，用底栏的「⟳ 校验」。 */
        elSub.textContent = cached ? '换用已下载的音频…' : '正在获取音频…';
        log('media', '直链播不了，改用本地副本', { title: song.title, cached: cached });
        withTimeout(resolveRemoteBlob(song, function (p) {
            elSub.textContent = '正在获取音频 ' + p + '%';
        }, function (stage) {
            /* ★ 标记可能过时（见 resolveRemoteBlob 里的说明）：真开始下载时改成明确文案，
               否则界面上会一直是「换用已下载的音频…」，看着像卡死。 */
            if (stage === 'download') elSub.textContent = '正在获取音频…';
        }), 15000, 'fallback:resolve').then(function (blob) {
            if (!blob) {
                fallbackFor = '';
                /* 拿不到（VIP / 无版权 / 平台没地址 / 读盘超时）⇒ 打标签留在列表，然后跳过。
                   标记只是状态，下次播到它还会再试一次。 */
                song.unplayable = true;
                saveLib();
                renderLib();
                autoNext('拿不到音频');
                return;
            }
            if (!playlist[index] || playlist[index].id !== song.id) return;   // 中途切歌了
            song.cached = true;
            song.unplayable = false;
            saveLib();
            var a = ensureAudio();
            /* ★ 兜底成功了：把可能已经排上队的「自动跳过」取消掉，
               否则 400ms 后会把这首刚救回来的歌切走（日志里就是这个现象）。 */
            cancelPendingSkip();
            lastAutoSkipSong = '';
            a.src = adoptObjUrl(song, blob);
            log('media', '已切到本地副本', { title: song.title, kb: Math.round(blob.size / 1024) });
            /* 换 src 之后要重新走一遍「先跳再播」：直链那次排的监听器还在，
               但这里再排一次更保险，免得又从 0:00 播一下。 */
            var stillSeek = a.__bomSeek > 0.5 ? a.__bomSeek : 0;
            startPlayback(a, stillSeek, true);
            /* 看门狗：兜底切到本地副本后如果迟迟没进入播放态，重试一次；
               再不行就自动跳过（用户反馈过「切到本地副本但一直卡在 100% 不播」）。 */
            setTimeout(function () {
                try {
                    if (isPlaying) return;
                    if (!a.getAttribute('src')) return;
                    log('media', '兜底后仍未播放，重试一次', {});
                    playAudio();
                    setTimeout(function () {
                        if (!isPlaying) {
                            log('media', '兜底后重试仍失败，自动跳过', {});
                            autoNext('兜底后播不了');
                        }
                    }, 700);
                } catch (e) { /* 忽略 */ }
            }, 800);
            if (stillSeek) a.__bomSeek = 0;
            renderLib();
        });
    }

    /* 统一的播放入口：所有 play() 都走这里 */
    function playAudio() {
        wantPlay = true;
        claimPlayback();
        /* 跨标签页对齐：如果刚被别的页面抢走/让出，就接着它的位置播，不用从头。 */
        try {
            var curSongId = (playlist[index] && playlist[index].id) || '';
            /* 曲目也同步：对方在播另一首时，切过去并接上它的位置 */
            if (BOM_REMOTE && BOM_REMOTE.songId && Date.now() - BOM_REMOTE.at < 15000 &&
                BOM_REMOTE.songId !== curSongId) {
                var ridx = -1;
                for (var ri = 0; ri < playlist.length; ri++) {
                    if (playlist[ri] && playlist[ri].id === BOM_REMOTE.songId) { ridx = ri; break; }
                }
                if (ridx >= 0) {
                    log('media', '同步到其他页面的曲目', { index: ridx, t: Math.round(BOM_REMOTE.cur) });
                    pendingSeek = BOM_REMOTE.cur;
                    BOM_REMOTE = null;
                    loadTrack(ridx, true);
                    return;
                }
            }
            if (BOM_REMOTE && BOM_REMOTE.songId === curSongId &&
                Date.now() - BOM_REMOTE.at < 15000 && audio &&
                Math.abs((audio.currentTime || 0) - BOM_REMOTE.cur) > 2) {
                var syncTo = BOM_REMOTE.cur;
                if (audio.readyState >= 1) {
                    try { audio.currentTime = syncTo; } catch (e) { /* 忽略 */ }
                } else {
                    /* 还没拿到元数据时给 currentTime 赋值会被忽略，等加载完再跳 */
                    audio.addEventListener('loadedmetadata', function () {
                        try { audio.currentTime = syncTo; } catch (e) { /* 忽略 */ }
                    }, { once: true });
                }
                log('media', '已同步到其他页面的播放位置', { t: Math.round(syncTo), ready: audio.readyState });
            }
        } catch (e) { /* 忽略 */ }
        var a = ensureAudio();
        /* 音频图接上之后，声音是经过 AudioContext 出去的；它要是挂起就静音。
           能 resume 就顺手 resume 一下（在手势链里调用时这个是有效的）。 */
        if (actx && actx.state === 'suspended') {
            var r = actx.resume();
            if (r && r.catch) r.catch(function () {});
        }
        var p = a.play();
        if (p && p.catch) {
            p.catch(function (err) {
                var why = (err && err.name) || '';
                if (why === 'NotAllowedError') { armOncePlay('点播放键继续播放（浏览器拦了自动播放）'); return; }
                if (why === 'AbortError') return;                 // 换来源导致的中断，不用提示
                /* 已经切到别的歌了，这个拒绝属于上一首，忽略 */
                if (a.__bomToken !== loadToken) return;
                log('autoplay', '播放入口被拒', { name: why });
                /* 到这一步说明元素根本放不了这份音频 ⇒ 同样自动跳过，
                   别只留一行「格式不支持」让用户干等。autoNext 内部有防抖，
                   error 事件和这里同时触发也只跳一次。 */
                if (why === 'NotSupportedError' || why === 'NotReadableError') {
                    /* ★ 直链被 CSP 拦时这里也会报 NotSupportedError，但 error 事件那边
                       正在走「下载成 blob」的兜底，而且往往一瞬间就成功（本地已有缓存）。
                       这里抢先 autoNext 会把刚救回来的歌切走 —— 日志里就是
                       「已切到本地副本」紧跟一条「next()」。所以直链歌的失败
                       一律交给兜底流程自己处理（它要么播起来，要么自己标 unplayable 再跳）。 */
                    var cur = playlist[index];
                    if (cur && cur.srcType === 'url' && cur.url) {
                        log('autoplay', '直链失败，交给本地副本兜底', { name: why });
                        return;
                    }
                    autoNext(why);
                    return;
                }
                elSub.textContent = '播不了：' + (why || '未知原因');
            });
        }
        return p;
    }

    /* 用户手势里调用：准备唯一的 audio 元素（要放在任何 play() 之前）。
       ★ 暂不接频谱：直链是跨域的，`createMediaElementSource` 接上之后
         AudioContext 拿不到数据会把声音整个吃掉（Chrome 的安全限制）。
         等直链能不能播这事有结论了再决定频谱怎么恢复。 */
    function prepareAudio() {
        ensureAudio();
        return audio;
    }

    function syncPlaying(v) {
        isPlaying = !!v;
        capsule.classList.toggle('is-playing', v);
        capsule.classList.toggle('is-idle', !v);
        /* ★ 波形指示挂在容器上：面板与胶囊共用同一份状态 */
        root.classList.toggle('is-playing', v);
        btnPlay.innerHTML = v ? ICON_PAUSE : ICON_PLAY;
        btnPlay.setAttribute('aria-label', v ? '暂停' : '播放');
        glyph.innerHTML = v ? ICON_PAUSE : ICON_PLAY;
        /* 波形：播放时启动真实频谱，暂停时归零并停掉 rAF（不占 CPU） */
        if (v) startWave(); else stopWave();
        /* 字幕：播放中每帧跟一次；暂停时停掉循环，并立刻刷一次（seek 后要即时对齐） */
        if (v) startSubtitleLoop();
        else { stopSubtitleLoop(); updateSubtitle(); }
    }

    /* 歌名切换：★ 照苹果那颗胶囊做「交叉滑动」
       —— 旧标题向左滑出（被容器裁掉），新标题从右侧滑入，两者短暂同时可见。
       视频里的证据：过渡中间帧能同时看到两段文字，且旧标题被左边界裁掉半截。
       时长 260ms，缓动 cubic-bezier(.32,.72,0,1)（起手快、收尾软）。 */
    var titleSwitchTimer = 0;
    /* 给胶囊与面板的封面设图（没有就保持渐变底） */
    function applyCover(cover) {
        [coverCapsule, coverPanel].forEach(function (host) {
            if (!host) return;
            var old = host.querySelector('img');
            if (old) old.remove();
            if (!cover) { host.style.backgroundImage = ''; return; }
            var img = new Image();
            img.alt = '';
            /* ★ 必须关掉原生拖拽：封面是 <img>，浏览器默认允许拖图片，
               用户按住封面拖播放器时会变成拖那张图（跟着鼠标的幽灵图），
               胶囊的 pointermove 直接断掉 —— 拖不动。 */
            img.draggable = false;
            img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;' +
                                'pointer-events:none;-webkit-user-drag:none;user-select:none';
            img.addEventListener('error', function () {
                // 直链失效就退回渐变底，不要让封面变成碎图
                if (img.parentNode) img.remove();
                host.style.backgroundImage = '';
            });
            img.src = cover;
            host.appendChild(img);
        });
    }

    function switchTitle(newName) {
        var span = elTitle.firstElementChild;
        if (!span) { elTitle.textContent = newName; return; }

        /* ★ 先把上一次动画彻底复位，再判断。
           旧写法是先 clearTimeout 再往下走，可 if 在 260ms 内又调一次时，
           is-leaving 已经被加上而负责移除它的那个定时器刚被清掉 ——
           标题就永久停在「滑出去」的位置，看起来是空的（用户反馈「大标题没了」）。
           快速连点下一首时必然触发。 */
        clearTimeout(titleSwitchTimer);
        elTitle.classList.remove('is-leaving', 'is-entering', 'is-scroll');
        elTitle.style.removeProperty('--pl-shift');
        elTitle.style.removeProperty('--pl-dur');
        span.style.transform = '';

        if (span.textContent === newName) {
            requestAnimationFrame(setupTitleMarquee);
            return;
        }
        var hasOld = span.textContent && span.textContent !== '未选择音频';
        if (!hasOld) {
            span.textContent = newName;
            requestAnimationFrame(setupTitleMarquee);
            return;
        }
        // 1) 旧标题向左滑出
        elTitle.classList.add('is-leaving');
        titleSwitchTimer = setTimeout(function () {
            // 2) 就位到右侧、去掉过渡
            elTitle.classList.remove('is-leaving');
            elTitle.classList.add('is-entering');
            span.textContent = newName;
            // 3) 强制回流一次，让"右侧待命"的起点生效
            void span.offsetWidth;
            elTitle.classList.remove('is-entering');
            requestAnimationFrame(function () {
                // 4) 滑回原位，然后判断要不要跑马灯
                setTimeout(setupTitleMarquee, 300);
            });
        }, 260);
    }

    /* 歌名滚动：只在文字真的超出容器时才滚。
       做法是主流播放器那套 —— 停一下 → 滑到末尾 → 停一下 → 滑回开头。
       速度恒定（约 42px/s），所以 --pl-dur 按距离算，长标题不会滚得飞快。 */
    function setupTitleMarquee() {
        var span = elTitle.firstElementChild;
        if (!span) return;
        elTitle.classList.remove('is-scroll');
        elTitle.style.removeProperty('--pl-shift');
        elTitle.style.removeProperty('--pl-dur');
        // 先复位，否则 scrollWidth 量的是上一次滚动的状态
        span.style.transform = '';
        var overflow = span.scrollWidth - elTitle.clientWidth;
        if (overflow <= 2) return;              // 没超，不动
        elTitle.style.setProperty('--pl-shift', '-' + Math.round(overflow + 24) + 'px');
        elTitle.style.setProperty('--pl-dur', (Math.round((overflow + 24) / 42 * 10) / 10 + 3) + 's');
        elTitle.classList.add('is-scroll');
    }

    /* 停止播放并清空当前源（删除正在播的歌时必须调，否则旧音频会继续放） */
    /* 自动播放被拒时：只记一个「等播放键」的标记，用户点一下播放键就续上。
       为什么会被拒：本地文件/直链都要先走一次异步（IndexedDB 或下载），等它回来时
       用户的点击手势早已失效（浏览器只认同步链里的 user activation）。 */
    var pendingPlay = false;

    /* 在用户手势里重试播放（toggle 用）。audio 已有 src 就直接播，没有就先加载 */
    function tryPlayAgain() {
        if (!audio || !audio.getAttribute('src')) {
            if (playlist.length) { try { loadTrack(index, true); } catch (e) { /* 忽略 */ } }
            return;
        }
        playAudio();
    }

    /* 副标题恢复成「n / 总数 · 歌手」。所有过程性提示（获取音频、播不了、点播放键）
       都只是临时状态，一旦真正播起来就该被它覆盖掉。 */
    function restoreSubTitle() {
        if (!playlist[index]) return;
        var t = playlist[index];
        elSub.textContent = (index + 1) + ' / ' + playlist.length + (t.artist ? ' · ' + t.artist : '');
    }

    /* 自动播放被拒后的处理。
       原来是**只设提示**、续播完全交给播放键（用户当时说「续播就是播放键管的」）。
       但实际用起来就是「刷新/跨页后一直停着，自动续播不生效」——因为浏览器策略下
       必须有手势，而提示又不够显眼。
       现在：如果开了「自动续播」（localStorage sl-autoresume ≠ '0'，默认开），
       就挂一个**一次性**的 pointerdown（捕获阶段、60 秒内有效）：
       用户点页面任何地方（包括播放键）都会把歌续上；关掉则保持原行为。 */
    var autoResumeArmed = false;
    /* 主脚本检测到路由变化时会派发这个事件：取消「等点击续播」的待命，
       并且如果之前是用户主动暂停的，就继续压住不播。 */
    window.addEventListener('bom-route-change', function () {
        pendingPlay = false;
        if (!wantPlay) { try { if (audio) audio.pause(); } catch (e) { /* 忽略 */ } }
    });
    function autoResumeOn() {
        try { return localStorage.getItem('sl-autoresume') !== '0'; } catch (e) { return true; }
    }
    function armOncePlay(msg) {
        pendingPlay = true;
        log('autoplay', '被拦，等待播放键', { msg: msg, auto: autoResumeOn() });
        elSub.textContent = msg || '点播放键继续播放';
        if (!autoResumeOn() || autoResumeArmed) return;
        autoResumeArmed = true;
        var armedHref = location.href;   /* 记录布防时的路由：换页后这一脚不算续播手势 */
        var timer = setTimeout(function () { cleanup(); }, 60000);
        function cleanup() {
            try { document.removeEventListener('pointerdown', onGesture, true); } catch (e) { /* 忽略 */ }
            try { clearTimeout(timer); } catch (e) { /* 忽略 */ }
            autoResumeArmed = false;
        }
        function onGesture() {
            cleanup();
            if (location.href !== armedHref) return;   /* 路由已变，别播 */
            if (wantPlay) return;
            log('autoplay', '首次手势，尝试续播', {});
            tryPlayAgain();
        }
        try { document.addEventListener('pointerdown', onGesture, true); } catch (e) { autoResumeArmed = false; }
    }

    function stopAndClear() {
        if (audio) {
            try { audio.pause(); } catch (e) { /* 忽略 */ }
            try { audio.removeAttribute('src'); audio.load(); } catch (e) { /* 忽略 */ }
        }
        curCues = [];
        lastSub = null;
        setSubtitleText('');
        stopWave();
        syncPlaying(false);
        root.style.setProperty('--pl-progress', '0');
        elCur.textContent = '0:00';
        elDur.textContent = '0:00';
    }

    function loadTrack(i, autoplay) {
        if (!playlist.length) { stopAndClear(); return; }
        /* 先停掉当前这首：后面可能是异步的（读 IndexedDB / 下载直链），
           不停的话旧歌会一直响着，跟新标题对不上。 */
        if (audio) { try { audio.pause(); } catch (e) { /* 忽略 */ } }
        index = (i + playlist.length) % playlist.length;
        var t = playlist[index];
        loadToken++;              // 新的一首：让上一首迟到的 error / play 回调作废
        fallbackFor = '';         // 新的一首，允许再兜一次底
        var songNow = lib.filter(function (s) { return s.id === t.id; })[0] || null;
        switchTitle(trackTitle(t));
        applyCover(songNow ? (songNow.cover || '') : '');
        elSub.textContent = (index + 1) + ' / ' + playlist.length + (t.artist ? ' · ' + t.artist : '');
        root.style.setProperty('--pl-progress', '0');
        elCur.textContent = '0:00';
        elDur.textContent = '0:00';
        curCues = parseLrc(t.lrc || '');
        lastSub = null;
        /* 直接走 updateSubtitle：没歌词时它会填「暂无歌词」，
           这样切歌瞬间框里不会先空一下 */
        updateSubtitle();

        /* 没有歌词就现拉一次（导入时没拉到、或老数据）。拉到会写回库并刷新字幕。 */
        if (!t.lrc && songNow && songNow.platform === 'netease' && songNow.platformId) {
            fetchLyric(songNow.platformId).then(function (lrc) {
                if (lrc) applyLyric(songNow, lrc);
            });
        }

        /* 设好 src 之后怎么开始：有续播位置就必须**先跳到位置再播**。
           以前是先 playAudio() 再等 loadedmetadata 去 seek，中间那几秒
           是从 0:00 开始播的（日志里「已切到本地副本」到「续播进度已落回」
           隔了 9 秒，用户能明显听到从头放了一下）。 */
        function startPlayback(a, seekTo, shouldPlay) {
            var begin = function () {
                if (seekTo > 0.5) {
                    try {
                        if (isFinite(a.duration) && seekTo < a.duration - 1) {
                            a.currentTime = seekTo;
                            log('resume', '续播进度已落回', { t: Math.round(seekTo) });
                        }
                    } catch (e) { /* 忽略 */ }
                }
                if (shouldPlay) playAudio();
            };
            if (seekTo > 0.5 && a.readyState < 1) {
                a.addEventListener('loadedmetadata', begin, { once: true });
            } else {
                begin();
            }
        }

        /* 切歌：只有一个 <audio>，换 src 即可。浏览器会自己 abort 上一首。 */
        function go(src) {
            if (!src) { autoNext('来源没有地址'); return; }
            var a = ensureAudio();
            log('media', '切歌', { title: trackTitle(t), srcType: t.srcType, src: String(src).slice(0, 60) });
            a.__bomToken = loadToken;
            /* ★ 续播的位置必须在这里落地：以前 pendingSeek 只在 tryResume 里设，
               而那时 audio 还没建，那段代码什么也没做，于是每次刷新进度都归零。 */
            var seekTo = pendingSeek;
            pendingSeek = 0;
            a.src = src;
            /* 记下来：直链失败后兜底会再换一次 src，那时还得知道要跳到哪 */
            a.__bomSeek = seekTo;
            startPlayback(a, seekTo, autoplay);
            renderLib();
        }

        if (t.__objUrl) {
                /* ★ 本次会话里已经下载过（引用池里的 blob URL 还活着）就直接用。
                   原来这里只判断 srcType === 'url' ⇒ 每次切回来都重新走直链，
                   被 CSP 拦下后再下载一遍（日志里每首都要等 2 秒）。 */
                go(t.__objUrl);
                return;
            }
            if (t.srcType === 'url') {
            /* ★ 2026-10-27（用户：「卡在且向左切不动歌」+ 日志）：
               日志里**每次**切歌都是「切歌 srcType=url → error code:4 blocked:true（CSP 拦）
               → 直链播不了，改用本地副本 → 命中已下载的音频 → 已切到本地副本」，
               然后就停在 0:00。而所有歌的 cached 都是 true ——
               这条"先失败再兜底"的链路要多一个异步往返，等兜底回来时已经脱离用户手势窗口，
               play() 被拒，表现就是切完不播（看着像卡住，点上一首/下一首也一样）。
               所以：**已知有本地副本就直接走 blob**，别再拿直链去撞 CSP。
               dbGet 是 1ms 级，还在手势窗口内，切完立刻出声。
               没缓存的仍走直链，失败再交给 tryFallbackToBlob 现下。 */
            /* ★ 先试缓存，再拉：不看 cached 标记，直接查 IndexedDB。
               标记可能过期（清过站点数据 / 写入失败），而盘上数据可能还在；
               反过来标着有、盘上没了也常见 —— 以盘为准最稳。 */
            withTimeout(dbGet(t.id), 6000, 'loadTrack:dbGet').then(function (blob) {
                if (blob && blob.size > 1024) {
                    if (!playlist[index] || playlist[index].id !== t.id) return;   /* 中途又切歌了 */
                    go(adoptObjUrl(t, blob));
                    return;
                }
                /* 盘上没有：把过期的标记清掉，再去拉直链（失败会走兜底下载） */
                if (t.cached) { t.cached = false; try { saveLib(); } catch (e) { /* 忽略 */ } }
                go(t.url);
            });
        } else if (t.__objUrl) {
            /* 已经解过 blob URL（本次会话内切回来）⇒ 同步执行，保住 user activation */
            go(t.__objUrl);
        } else {
            dbGet(t.id).then(function (blob) {
                if (!blob) {
                    /* IndexedDB 里没有这份音频（换过浏览器 / 清过数据）⇒ 同样跳过 */
                    elSub.textContent = '音频数据丢失（可能换过浏览器），自动跳过…';
                    autoNext('本地音频数据丢失');
                    return;
                }
                go(adoptObjUrl(t, blob));
            });
        }
    }

    /* 播放 / 暂停切换。
       ★ 状态看自己维护的 isPlaying，不看 audio.paused —— 音频图没接上时
         paused 会失真，导致点播放键反而走了暂停分支（用户反馈「点不动」）。 */
    function toggle() {
        if (!playlist.length) { fileInput.click(); return; }
        /* 手势里先把元素和音频图准备好：AudioContext 只有在这里才会 running */
        prepareAudio();
        if (isPlaying || wantPlay) {
            wantPlay = false;
            try { audio.pause(); } catch (e) { /* 忽略 */ }
            return;
        }
        pendingPlay = false;
        tryPlayAgain();
    }

    /* 顺序 / 随机 / 列表循环 / 单曲循环 */
    /* 切歌节流：点一次「下一首」只该走一次。
       以前有一次点击跳两首的情况（用户反馈），来源不止一个（按钮 / 播完 / 自动跳过 /
       键盘），所以统一在这里按 from 记账，250ms 内的第二次直接忽略并写日志。 */
    var lastNavAt = 0;

    function next(from, force) {
        var now = Date.now();
        /* force：由 prev() 在 shuffle 分支转调时使用 —— prev 已经更新过 lastNavAt，
           不跳过这一层的话这次 next 会被自己刚设的时间戳吞掉（上一首永远不动）。 */
        if (!force && now - lastNavAt < 250) {
            log('media', '切歌被节流忽略', { from: from || '未知' });
            return;
        }
        lastNavAt = now;
        log('media', 'next()', { from: from || '未知', index: index, len: playlist.length });
        if (!playlist.length) return;
        /* 正常切歌（按钮 / 播完 / 键盘）说明用户还想继续听，把连续失败的账清掉；
           只有「自动跳过」自己链式跳时才累加，否则播几首正常的就把上限刷没了。 */
        if (from !== '自动跳过') { autoSkipCount = 0; lastAutoSkipSong = ''; }
        var mode = currentMode();
        if (mode === 'shuffle') {
            /* 随机范围 = 当前队列（也就是点进来的那个歌单）。
               但不能纯随机：得先排除被标记为播不了的（unplayable / 版权受限），
               再排除刚失败过的 —— 否则会一直在那几首坏歌之间来回跳。
               逐级放宽：坏歌都排掉 → 只排坏歌 → 只剩「不是当前这首」。 */
            if (playlist.length <= 1) { loadTrack(0, true); return; }
            var filters = [
                function (i) {
                    var c = playlist[i];
                    if (i === index) return false;
                    if (c.unplayable) return false;
                    if (typeof c.fee === 'number' && c.fee !== 0 && c.fee !== 8) return false;
                    if (recentFailed[c.id]) return false;
                    return true;
                },
                function (i) {
                    var c = playlist[i];
                    if (i === index) return false;
                    if (c.unplayable) return false;
                    if (typeof c.fee === 'number' && c.fee !== 0 && c.fee !== 8) return false;
                    return true;
                },
                function (i) { return i !== index; }
            ];
            var chosen = -1;
            for (var f = 0; f < filters.length && chosen < 0; f++) {
                var pool = [];
                for (var k = 0; k < playlist.length; k++) if (filters[f](k)) pool.push(k);
                if (pool.length) chosen = pool[Math.floor(Math.random() * pool.length)];
            }
            loadTrack(chosen < 0 ? index : chosen, true);
            return;
        }
        // 自然结束的单曲重播由 onEnded 处理。主动切歌和失败跳过都要前进。
        if (mode === 'repeat-all' || mode === 'repeat-one') {
            var ri = findPlayableFrom(index, 1, true);
            if (ri < 0) { stopAtEnd(); return; }
            loadTrack(ri, true);
            return;
        }
        /* order：往后找第一首能播的，到末尾就停 */
        var oi = findPlayableFrom(index, 1, false);
        if (oi < 0) { stopAtEnd(); return; }
        loadTrack(oi, true);
    }

    /* 队列里再没有能播的歌了 */
    function stopAtEnd() {
        if (audio) { try { audio.pause(); } catch (e) { /* 忽略 */ } }
        syncPlaying(false);
        elSub.textContent = '这个歌单里没有还能播的歌了';
        log('media', '没有可播的歌，停止', { len: playlist.length });
    }

    function prev(from) {
        var now = Date.now();
        if (now - lastNavAt < 250) {
            log('media', '切歌被节流忽略', { from: from || '未知（上一首）' });
            return;
        }
        lastNavAt = now;
        log('media', 'prev()', { from: from || '未知', index: index, len: playlist.length });
        if (!playlist.length) return;
        autoSkipCount = 0;
        lastAutoSkipSong = '';
        var mode = currentMode();
        if (mode === 'shuffle') { next('上一首(随机)', true); return; }
        /* 往前找第一首能播的；到队首时**绕回队尾**（原来直接停在原地，
           用户体感就是"向左切不动歌"）。 */
        var pi = findPlayableFrom(index, -1, true);
        if (pi < 0) {
            elSub.textContent = '前面没有能播的歌了';
            return;
        }
        loadTrack(pi, true);
    }

    /* 播完一首时：单曲循环重播同一首，其它交给 next() */
    function onEnded() {
        /* ★ 防御：切 src 时元素有时会误触发 ended（播放位置其实还没到末尾），
           一旦被当成「播放完成」就会自动切下一首 —— 表现就是「从开始播放一直切歌」。
           正常播完时 currentTime 必然已经贴近 duration，用它做判据。 */
        if (audio && isFinite(audio.duration) && audio.duration > 2) {
            if (audio.currentTime < audio.duration - 1.5) {
                log('media', '忽略一次可疑的 ended（没播到末尾）', {
                    cur: Math.round(audio.currentTime * 10) / 10,
                    dur: Math.round(audio.duration * 10) / 10
                });
                return;
            }
        }
        var mode = currentMode();
        if (mode === 'repeat-one') {
            if (audio) { try { audio.currentTime = 0; } catch (e) { /* 忽略 */ } }
            playAudio();
            return;
        }
        next('播完一首');
    }

    /* ---------- 打开 / 收起 ---------- */
    function setOpen(v) {
        open = v;
        root.classList.toggle('is-open', v);
        capsule.setAttribute('aria-label', v ? '收起音乐播放器' : '展开音乐播放器');
        log('ui', v ? '展开' : '收起');
        /* 展开后检查面板有没有出屏（贴边、靠近角落时容易超出） */
        if (v) setTimeout(ensurePanelVisible, 240);
    }

    /* ---------- 事件 ---------- */
    capsule.addEventListener('click', function () { setOpen(true); });
    capsule.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(true); }
    });

    btnPlay.addEventListener('click', toggle);
    btnPrev.addEventListener('click', function () { prev('按钮'); });
    btnNext.addEventListener('click', function () { next('按钮'); });
    /* 前进/后退 10 秒（iOS 那颗胶囊没有这两个键，但桌面端很实用） */
    function seekBy(delta) {
        if (!audio || !isFinite(audio.duration)) return;
        audio.currentTime = Math.min(audio.duration, Math.max(0, audio.currentTime + delta));
        updateSubtitle();          // 跳转后立刻对齐字幕，不等 timeupdate
    }
    btnBack.addEventListener('click', function () { seekBy(-10); });
    btnFwd.addEventListener('click', function () { seekBy(10); });
    coverPanel.addEventListener('click', function () { fileInput.click(); });
    coverCapsule.addEventListener('click', function (e) {
        e.stopPropagation();
        if (playlist.length) { toggle(); } else { fileInput.click(); }
    });

    fileInput.addEventListener('change', function () {
        if (fileInput.files && fileInput.files.length) addFiles(fileInput.files);
        fileInput.value = '';
    });

    /* 进度条：点击跳转 */
    track.addEventListener('click', function (e) {
        if (!audio || !isFinite(audio.duration)) return;
        var r = track.getBoundingClientRect();
        var p = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
        audio.currentTime = p * audio.duration;
        updateSubtitle();          // 同上
    });

    /* 音量条已移除（系统音量即可），所以这里不再有静音/音量事件 */

    /* ---------- 播放模式（控制行最左那颗） ---------- */
    function applyModeButton() {
        if (!btnMode) return;
        var mi = modeInfo(currentMode());
        btnMode.textContent = mi.icon;
        btnMode.title = '播放模式：' + mi.name + '（点击切换）';
        btnMode.setAttribute('aria-label', btnMode.title);
    }
    btnMode.addEventListener('click', function () {
        var cur = currentMode();
        var idx = 0;
        for (var i = 0; i < MODES.length; i++) if (MODES[i].key === cur) idx = i;
        var nextKey = MODES[(idx + 1) % MODES.length].key;
        setCurrentMode(nextKey);
        applyModeButton();
        renderLib();          // 歌单行里也显示了当前模式，一起刷新
        log('ui', '切换播放模式', { mode: nextKey, scope: curPlaylistId || '散曲（全部）' });
    });

    /* ---------- 音乐库弹窗事件 ---------- */
    btnSettings.addEventListener('click', openLib);
    document.getElementById('lib-close').addEventListener('click', closeLib);
    document.getElementById('lib-edit-close').addEventListener('click', closeLib);
    document.getElementById('lib-back').addEventListener('click', function () { showList(); renderLib(); });
    document.getElementById('lib-f-cancel').addEventListener('click', function () { showList(); renderLib(); });
    libMask.addEventListener('click', function (e) { if (e.target === libMask) closeLib(); });

    /* 点上传 */
    document.getElementById('lib-upload').addEventListener('click', function () { libFileInput.click(); });
    libFileInput.addEventListener('change', function () {
        if (libFileInput.files && libFileInput.files.length) {
            addFiles(libFileInput.files).then(function () { renderLib(); });
        }
        libFileInput.value = '';
    });

    /* 直链导入 */
    /* 分段选择：切类型时同步 placeholder 与按钮文案 */
    function setImportKind(kind) {
        importKind = kind === 'playlist' ? 'playlist' : 'song';
        [].slice.call(libSeg.querySelectorAll('button')).forEach(function (b) {
            b.classList.toggle('on', b.getAttribute('data-kind') === importKind);
        });
        if (importKind === 'playlist') {
            libUrlInput.placeholder = '输入网易云歌单链接或歌单 ID（一行一个）\n例如 8840977624\n或 https://music.163.com/#/playlist?id=8840977624';
            document.getElementById('lib-url-add').textContent = '导入歌单';
        } else {
            libUrlInput.placeholder = '输入音乐直链或网易云歌曲 ID（一行一条）\n例如 https://…/song.mp3\n或 33894312';
            document.getElementById('lib-url-add').textContent = '添加';
        }
    }
    libSeg.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('button[data-kind]') : null;
        if (!b) return;
        setImportKind(b.getAttribute('data-kind'));
        libUrlInput.focus();
    });

    function doAddUrl() {
        var raw = libUrlInput.value;
        if (!raw.trim()) { libUrlInput.focus(); return; }

        if (importKind === 'playlist') {
            /* 歌单模式：纯数字一律当歌单 ID（不套歌曲那条 5~12 位的规则），
               歌单链接从中抽 id。 */
            var ids = [];
            var unsupportedPlaylists = 0;
            String(raw).split(/\r?\n/).forEach(function (line) {
                var s = line.trim();
                if (!s) return;
                var m = /playlist\?id=(\d+)/.exec(s) || /playlist\/(\d+)/.exec(s);
                if (m) { ids.push(m[1]); return; }
                if (/^\d+$/.test(s)) { ids.push(s); return; }
                /* 别的平台的歌单：不是「认不出」，是这个平台不支持 */
                if (/kugou\.com|y\.qq\.com|kuwo\.cn|bilibili\.com|b23\.tv/i.test(s)) { unsupportedPlaylists++; return; }
                // 形如 https://music.163.com/#/playlist?id=… 已覆盖；其它链接给出提示
                if (/^https?:\/\//i.test(s)) ids.push('');   // 占位，下面统计为认不出
            });
            var badPl = ids.filter(function (x) { return !x; }).length;
            ids = ids.filter(Boolean);

            var otherTip = '';
            if (unsupportedPlaylists) {
                otherTip = '<br><b>只支持网易云歌单</b>。' +
                    '酷狗 / QQ 音乐的歌单都要登录态才给曲目（酷狗的 <code>songlist/gcid_…</code> 未登录直接 302 回首页），' +
                    '拿不到列表。' +
                    '<br>替代办法：把歌单里的歌逐首用<b>直链</b>加进来，或者换成网易云歌单。';
            }

            if (!ids.length) {
                libImportHint.innerHTML =
                    (unsupportedPlaylists ? '' : '认不出歌单 ID。<br>可以填 <b>8840977624</b> 这样的纯数字，或整条网易云歌单链接。') +
                    (badPl ? '<br>有 ' + badPl + ' 行是链接但没找到歌单 ID。' : '') +
                    otherTip;
                return;
            }
            if (otherTip) libImportHint.innerHTML = otherTip;
            log('import', '歌单模式导入', { count: ids.length, ids: ids.join(',') });
            libUrlInput.value = '';
            libImportHint.innerHTML = '正在解析 ' + ids.length + ' 个歌单…';
            var acc = { added: 0, names: [], needGM: 0, failed: 0 };
            var seq = Promise.resolve();
            ids.forEach(function (pid) {
                seq = seq.then(function () {
                    return importPlaylist({ platform: 'netease', id: pid }).then(function (res) {
                        log('import', '歌单解析结果', res);
                        if (res.needGM) acc.needGM++;
                        else if (res.error) acc.failed++;
                        else {
                            acc.added += res.added;
                            acc.names.push(res.name + '（' + res.total + ' 首）');
                            /* 导入完就在后台把音频下好并打标记 */
                            if (res.songs && res.songs.length) queuePrefetch(res.songs);
                        }
                    });
                });
            });
            seq.then(function () {
                var out = [];
                if (acc.names.length) out.push('已导入歌单：<b>' + acc.names.join('</b>、<b>') + '</b>，新增 ' + acc.added + ' 首');
                if (acc.failed) out.push(acc.failed + ' 个歌单拉取失败');
                if (acc.needGM) {
                    var diag = '';
                    var grants = '';
                    try {
                        var g = window.__bomGM || {};
                        diag = 'window.__bomGM=' + (g.hasGM ? '有请求函数' : '没有请求函数');
                        grants = g.grants || '(读不到)';
                    } catch (e) { diag = '(读不到窗口状态)'; }
                    out.push('有 ' + acc.needGM + ' 个歌单没能解析。<br>' +
                        '<b>诊断</b>：' + diag + '<br>' +
                        '<b>篡改猴实际授予的 @grant</b>：' + grants + '<br>' +
                        (grants.indexOf('GM_xmlhttpRequest') >= 0
                            ? '权限是有的，但沙箱里没给到函数 —— 请<b>到篡改猴管理面板删掉这个脚本，再用安装链接重装一次</b>（手动粘贴的版本更新后 @grant 不会重新解析）。'
                            : '权限列表里<b>没有 GM_xmlhttpRequest</b> —— 说明你装的版本还没有这个权限。请用安装链接重装最新版脚本。') +
                        '<br>临时办法：切到「歌曲」，一行一个歌曲 ID 粘进来（会自动合成外链直链）。');
                }
                libImportHint.innerHTML = out.join('<br>');
            });
            return;
        }

        /* 歌曲模式：歌单链接会被提示切类型 */
        log('import', '歌曲模式导入', { lines: String(raw).split(/\r?\n/).length, raw: String(raw).slice(0, 300) });
        var r = importLines(raw);
        log('import', '歌曲模式结果', { added: r.added, dup: r.dup, bad: r.bad, playlists: r.playlists.length });
        libUrlInput.value = '';
        var msgs = [];
        if (r.added) msgs.push('已添加 <b>' + r.added + '</b> 首');
        if (r.dup) msgs.push('跳过 ' + r.dup + ' 首重复的');
        if (r.unsupported) msgs.push('<b>' + r.unsupported + '</b> 行暂不支持（QQ 音乐 / 酷我 / B站 拿不到音频地址）');
        if (r.bad) msgs.push('<b>' + r.bad + '</b> 行认不出来');
        if (r.playlists.length) {
            msgs.push('检测到 <b>' + r.playlists.length + '</b> 个歌单链接 —— 请切到「歌单」再导入');
        }
        if (!msgs.length) { libImportHint.textContent = '这些行都认不出来'; return; }
        if (r.added) msgs.push('注意：网易云外链只有免费/有版权的歌能播');
        libImportHint.innerHTML = msgs.join(' · ');
        var last = libItems.lastElementChild;
        if (last) last.scrollIntoView({ block: 'nearest' });

        /* 用 ID 导入的先显示临时名，这里串行去补真实信息（列表会显示"正在获取信息…"） */
        if (r.newSongs && r.newSongs.length) {
            libImportHint.innerHTML = msgs.join(' · ') + '<br>正在获取 ' + r.newSongs.length + ' 首的歌曲信息…';
            log('import', '开始补全信息', { count: r.newSongs.length });
            enrichSongs(r.newSongs, function (ok, fail) {
                log('import', '补全完成', { ok: ok, fail: fail });
                dedupeByIdentity();
                var tail = '信息补全：成功 <b>' + ok + '</b> 首';
                if (fail) {
                    tail += '，' + fail + ' 首没拉到（保留临时名，可以点 ✎ 手动改，或稍后重试）';
                    if (!getGMX()) tail += '<br>没有 GM 的跨域请求能力 ⇒ 全部会失败，请按上面「歌单」模式里的诊断处理。';
                }
                if (r.playlists.length) tail += '<br>检测到 ' + r.playlists.length + ' 个歌单链接 —— 请切到「歌单」再导入';
                libImportHint.innerHTML = '已添加 <b>' + r.added + '</b> 首 · ' + tail;
                /* 新加的直链歌：后台把音频下好并打标记 */
                if (r.newSongs && r.newSongs.length) queuePrefetch(r.newSongs);
            });
        }
    }
    document.getElementById('lib-url-add').addEventListener('click', doAddUrl);
    document.getElementById('lib-logbtn').addEventListener('click', downloadLog);
    document.getElementById('lib-verifybtn').addEventListener('click', verifyLibrary);
    libUrlInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); doAddUrl(); }
    });

    /* 编辑：替换音频文件（→ 本地） */
    fReplace.addEventListener('click', function () { libReplaceInput.click(); });
    libReplaceInput.addEventListener('change', function () {
        var f = libReplaceInput.files && libReplaceInput.files[0];
        libReplaceInput.value = '';
        if (!f || !editing) return;
        if (!/^audio\//.test(f.type) && !/\.(mp3|flac|m4a|aac|ogg|opus|wav|webm)$/i.test(f.name)) return;
        editing.newBlob = f;
        editing.newName = f.name;
        editing.newUrl = '';                  // 二选一
        fSrcName.textContent = f.name + '（改用本地文件，待保存）';
        fUrlRow.hidden = true;
    });

    /* 编辑：改用直链（→ URL），本地文件也能转过去 */
    fToUrl.addEventListener('click', function () {
        fUrlRow.hidden = false;
        fUrl.focus();
        if (!fUrl.value) fUrl.select();
    });
    document.getElementById('lib-f-urlok').addEventListener('click', function () {
        if (!editing) return;
        var u = normalizeUrl(fUrl.value);
        if (!u) { fUrl.focus(); return; }
        editing.newUrl = u;
        editing.newBlob = null;               // 二选一
        editing.newName = '';
        var plat = detectPlatform(u);
        fSrcName.textContent = u.length > 46 ? u.slice(0, 46) + '…' : u;
        if (plat) fSrcName.textContent += '（' + plat.name + (plat.id ? ' #' + plat.id : '') + '）';
        fSrcName.textContent += '（改用直链，待保存）';
        fUrlRow.hidden = true;
    });
    fUrl.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); document.getElementById('lib-f-urlok').click(); }
    });

    /* 编辑：从 .lrc 文件导入字幕 */
    document.getElementById('lib-f-lrcfile').addEventListener('click', function () { libLrcInput.click(); });
    libLrcInput.addEventListener('change', function () {
        var f = libLrcInput.files && libLrcInput.files[0];
        libLrcInput.value = '';
        if (!f) return;
        var fr = new FileReader();
        fr.onload = function () { fLrc.value = String(fr.result || ''); };
        fr.readAsText(f);
    });

    /* 编辑：封面 —— 三个来源（上传 / 直链 / 清除），清除后可以重设 */
    document.getElementById('lib-f-coverfile').addEventListener('click', function () { libCoverInput.click(); });
    libCoverInput.addEventListener('change', function () {
        var f = libCoverInput.files && libCoverInput.files[0];
        libCoverInput.value = '';
        if (!f || !editing) return;
        if (!/^image\//.test(f.type)) return;
        shrinkImage(f).then(function (dataUri) {
            if (!dataUri) { fCoverHint.textContent = '这张图读不出来，换一张试试'; return; }
            editing.newCover = dataUri;
            editing.coverCleared = false;
            setCoverPreview(dataUri);
            fCoverHint.textContent = '已选图片（约 ' + Math.round(dataUri.length / 1024) + ' KB），保存后生效';
        });
    });

    document.getElementById('lib-f-coverurl').addEventListener('click', function () {
        fCoverRow.hidden = false;
        fCoverInput.focus();
    });
    document.getElementById('lib-f-coverok').addEventListener('click', function () {
        if (!editing) return;
        var u = normalizeUrl(fCoverInput.value);
        if (!u) { fCoverInput.focus(); return; }
        editing.newCover = u;
        editing.coverCleared = false;
        setCoverPreview(u);
        fCoverRow.hidden = true;
        fCoverHint.textContent = '已设置图片直链，保存后生效';
    });
    fCoverInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); document.getElementById('lib-f-coverok').click(); }
    });

    document.getElementById('lib-f-coverclear').addEventListener('click', function () {
        if (!editing) return;
        editing.newCover = '';
        editing.coverCleared = true;
        setCoverPreview('');
        fCoverRow.hidden = true;
        fCoverInput.value = '';
        fCoverHint.textContent = '已清除，保存后生效（之后还可以重新选）';
    });

    /* 编辑：从平台重新拉一次信息（手动触发，能看到确切结果） */
    document.getElementById('lib-f-fetch').addEventListener('click', function () {
        if (!editing) return;
        var song = lib.filter(function (s) { return s.id === editing.id; })[0];
        if (!song) return;
        var out = document.getElementById('lib-f-fetchresult');
        var plat = song.platform || (detectPlatform(song.url || '') || {}).key || '';
        var pid = song.platformId || (detectPlatform(song.url || '') || {}).id || '';
        if (!plat || !pid) { out.textContent = '这首没有平台 ID（本地文件，或直链里认不出 ID）'; return; }
        if (!getGMX()) {
            out.textContent = '没有 GM 的跨域请求能力，拉不到。（诊断：' +
                (window.__bomGM ? (window.__bomGM.grants || '(无 grant)') : '(无 __bomGM)') + '）';
            return;
        }
        out.textContent = '正在请求 ' + plat + ' #' + pid + ' …';
        fetchPlatformMeta(plat, pid).then(function (meta) {
            if (!meta) {
                var log = (window.__bomMetaLog || []).slice(-1)[0];
                out.textContent = '没拉到。' + (log ? '（' + (log.err || ('状态 ' + log.status)) + '）' : '');
                return;
            }
            fTitle.value = meta.title || fTitle.value;
            fArtist.value = meta.artist || fArtist.value;
            var extra = [];
            if (meta.album) extra.push('专辑 ' + meta.album);
            if (meta.duration) extra.push(fmtDur(meta.duration));
            if (meta.fee === 1) extra.push('VIP 歌，外链大概率播不了');
            out.textContent = '已填入' + (extra.length ? '（' + extra.join(' · ') + '）' : '') + '，点保存生效';
            log('edit', '从平台获取信息成功', meta);
            if (meta.cover) {
                editing.newCover = meta.cover;
                editing.coverCleared = false;
                setCoverPreview(meta.cover);
            }
        });
    });

    /* 编辑：保存 */
    document.getElementById('lib-f-save').addEventListener('click', function () {
        if (!editing) return;
        var song = lib.filter(function (s) { return s.id === editing.id; })[0];
        if (!song) { showList(); return; }
        song.title = fTitle.value.trim() || '未命名';
        song.artist = fArtist.value.trim();
        song.lrc = fLrc.value;
        /* 封面：编辑期间暂存在 editing.newCover / coverCleared
             newCover 有值   ⇒ 用新的（上传的 data URI 或直链 URL）
             coverCleared    ⇒ 清空
             都没有          ⇒ 保持原样 */
        if (editing.newCover) {
            song.cover = editing.newCover;
            song.coverFrom = editing.newCover.indexOf('data:') === 0 ? 'upload' : 'url';
        } else if (editing.coverCleared) {
            song.cover = '';
            song.coverFrom = '';
        }
        var doSave = function () {
            saveLib();
            syncPlaylist();
            // 若改的是当前曲目，立刻生效（标题、字幕、来源）
            if (playlist[index] && playlist[index].id === song.id) {
                switchTitle(song.title);
                applyCover(song.cover || '');
                elSub.textContent = (index + 1) + ' / ' + playlist.length + (song.artist ? ' · ' + song.artist : '');
                curCues = parseLrc(song.lrc || '');
                lastSub = null;
                setSubtitleText('');
                // 来源变了就重新加载这一首（保留播放位置没意义，直接从头）
                if (editSrcChanged) loadTrack(index, false);
            }
            editing = null;
            showList();
            renderLib();
        };

        /* 来源切换：两个方向都要把另一侧的数据清掉，避免僵尸数据占空间 */
        var editSrcChanged = false;
        if (editing.newBlob) {
            dbPut(song.id, editing.newBlob).then(function (ok) {
                if (ok) {
                    song.srcType = 'file';
                    song.url = '';
                    song.fileName = editing.newName;
                    song.platform = '';
                    song.platformId = '';
                    editSrcChanged = true;
                }
                doSave();
            });
        } else if (editing.newUrl) {
            /* 本地文件改编直链：删掉 IndexedDB 里的 Blob */
            if (song.srcType === 'file') dbDel(song.id);
            song.srcType = 'url';
            song.url = editing.newUrl;
            song.fileName = '';
            var plat = detectPlatform(song.url);
            song.platform = plat ? plat.key : '';
            song.platformId = plat ? plat.id : '';
            editSrcChanged = true;
            /* 有平台 ID 就顺便试拉一次信息（注入洛谷后才真的能拿到） */
            if (plat && plat.id) {
                fetchPlatformMeta(plat.key, plat.id).then(function (meta) {
                    if (!meta) { doSave(); return; }
                    if (meta.title) song.title = meta.title;
                    if (meta.artist) song.artist = meta.artist;
                    if (meta.album) song.album = meta.album;
                    if (meta.cover) song.cover = meta.cover;
                    if (meta.duration) song.duration = meta.duration;
                    doSave();
                });
                return;
            }
            doSave();
        } else {
            doSave();
        }
    });

    /* ---------- 键盘：Esc 关弹窗优先 ---------- */
    document.addEventListener('keydown', function (e) {
        var t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
        if (e.key === ' ') { e.preventDefault(); toggle(); }
        else if (e.key === 'ArrowRight') { prev('键盘'); }        /* 按音乐播放器的习惯：右=上一首 */
        else if (e.key === 'ArrowLeft') { next('键盘'); }
        else if (e.key === 'Escape' && open) { setOpen(false); }
    });

    /* 拖放文件 */
    var dragDepth = 0;
    document.addEventListener('dragenter', function (e) {
        e.preventDefault();
        dragDepth++;
        if (dropHint) dropHint.classList.add('is-on');
    });
    document.addEventListener('dragover', function (e) { e.preventDefault(); });
    document.addEventListener('dragleave', function () {
        dragDepth = Math.max(0, dragDepth - 1);
        if (!dragDepth && dropHint) dropHint.classList.remove('is-on');
    });
    document.addEventListener('drop', function (e) {
        e.preventDefault();
        dragDepth = 0;
        if (dropHint) dropHint.classList.remove('is-on');
        if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
    });

    /* ---------- 拖拽移动 + 任意边框吸附 ----------
       ★ 之前只吸"最近的角"（横向、纵向各取一条边），所以永远停在某个角上。
       现在改成「**四条边里只吸最近的那一条**」：另一个方向保持自由（用绝对 px 定位，
       位置不跳）。面板朝哪边展开由"吸哪条边 + 那一侧有没有空间"共同决定。 */
    var dragInfo = null;
    var EDGE = 20;

    function dock(h, v) {
        root.setAttribute('data-dock-h', h);
        root.setAttribute('data-dock-v', v);
    }
    dock('right', 'bottom');   // 默认右下

    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

    capsule.addEventListener('pointerdown', function (e) {
        if (e.button !== 0) return;
        var r = root.getBoundingClientRect();
        dragInfo = { startX: e.clientX, startY: e.clientY, moved: false, rect: r, pointerId: e.pointerId };
        try { capsule.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
        log('drag', '开始拖拽', { left: Math.round(r.left), top: Math.round(r.top) });
    });

    capsule.addEventListener('pointermove', function (e) {
        if (!dragInfo) return;
        var dx = e.clientX - dragInfo.startX, dy = e.clientY - dragInfo.startY;
        if (!dragInfo.moved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
            dragInfo.moved = true;
            root.classList.add('is-dragging');
        }
        if (dragInfo.moved) root.style.translate = dx + 'px ' + dy + 'px';
    });

    capsule.addEventListener('pointerup', function (e) {
        if (!dragInfo) return;
        var d = dragInfo;
        dragInfo = null;
        root.classList.remove('is-dragging');
        root.style.translate = '';
        try { capsule.releasePointerCapture(d.pointerId); } catch (err) { /* 忽略 */ }
        if (!d.moved) return;

        var W = d.rect.width, H = d.rect.height;
        var nx = d.rect.left + (e.clientX - d.startX);
        var ny = d.rect.top + (e.clientY - d.startY);

        /* 四条边的距离，取最小的一条吸附 */
        var cands = [
            { side: 'left',   dist: nx },
            { side: 'right',  dist: window.innerWidth - (nx + W) },
            { side: 'top',    dist: ny },
            { side: 'bottom', dist: window.innerHeight - (ny + H) }
        ];
        cands.sort(function (a, b) { return a.dist - b.dist; });
        var side = cands[0].side;

        /* 先把四条边都清掉，再只设需要的那两条（另一维用绝对 px，位置不跳） */
        root.style.left = 'auto';
        root.style.right = 'auto';
        root.style.top = 'auto';
        root.style.bottom = 'auto';

        var h = 'right', v = 'bottom';
        if (side === 'left') {
            root.style.left = EDGE + 'px';
            root.style.top = clamp(ny, EDGE, window.innerHeight - H - EDGE) + 'px';
            h = 'left';
            v = (ny + H / 2 < window.innerHeight / 2) ? 'top' : 'bottom';
        } else if (side === 'right') {
            root.style.right = EDGE + 'px';
            root.style.top = clamp(ny, EDGE, window.innerHeight - H - EDGE) + 'px';
            h = 'right';
            v = (ny + H / 2 < window.innerHeight / 2) ? 'top' : 'bottom';
        } else if (side === 'top') {
            root.style.top = EDGE + 'px';
            root.style.left = clamp(nx, EDGE, window.innerWidth - W - EDGE) + 'px';
            v = 'top';
            h = (nx + W / 2 < window.innerWidth / 2) ? 'left' : 'right';
        } else {
            root.style.bottom = EDGE + 'px';
            root.style.left = clamp(nx, EDGE, window.innerWidth - W - EDGE) + 'px';
            v = 'bottom';
            h = (nx + W / 2 < window.innerWidth / 2) ? 'left' : 'right';
        }

        dock(h, v);
        log('dock', '吸附', { side: side, h: h, v: v, left: Math.round(nx), top: Math.round(ny) });

        /* 展开状态下跟着修正面板位置，别出屏 */
        if (open) setTimeout(ensurePanelVisible, 60);
    });

    /* ---------- 保证面板完整在视口内 ----------
       面板是绝对定位在容器上的，容器贴哪条边、面板就往反方向铺开。
       如果那侧空间不够，就翻方向；翻完还不够，就把容器本身挪回来。 */
    function ensurePanelVisible() {
        if (!open) return;
        requestAnimationFrame(function () {
            var pr = panel.getBoundingClientRect();
            var vw = window.innerWidth, vh = window.innerHeight;
            var overL = pr.left < 0, overR = pr.right > vw;
            var overT = pr.top < 0, overB = pr.bottom > vh;

            /* ① 先试着翻展开方向（改 data-dock-*） */
            if (overL || overR) {
                var h = root.getAttribute('data-dock-h') || 'right';
                dock(h === 'left' ? 'right' : 'left', root.getAttribute('data-dock-v') || 'bottom');
                pr = panel.getBoundingClientRect();
                overL = pr.left < 0; overR = pr.right > vw;
            }
            if (overT || overB) {
                var v = root.getAttribute('data-dock-v') || 'bottom';
                dock(root.getAttribute('data-dock-h') || 'right', v === 'top' ? 'bottom' : 'top');
                pr = panel.getBoundingClientRect();
                overT = pr.top < 0; overB = pr.bottom > vh;
            }

            /* ② 还出屏就把容器整体平移回来（只动自由的那一维） */
            var dx = 0, dy = 0;
            if (pr.left < 8) dx = 8 - pr.left;
            else if (pr.right > vw - 8) dx = (vw - 8) - pr.right;
            if (pr.top < 8) dy = 8 - pr.top;
            else if (pr.bottom > vh - 8) dy = (vh - 8) - pr.bottom;

            if (dx || dy) {
                var cr = root.getBoundingClientRect();
                /* 用 left/top 表达新位置（清掉 right/bottom，避免互相打架） */
                var newLeft = clamp(cr.left + dx, EDGE, vw - cr.width - EDGE);
                var newTop = clamp(cr.top + dy, EDGE, vh - cr.height - EDGE);
                root.style.right = 'auto';
                root.style.bottom = 'auto';
                root.style.left = newLeft + 'px';
                root.style.top = newTop + 'px';
                log('dock', '面板越界，已修正容器位置', { dx: Math.round(dx), dy: Math.round(dy), left: Math.round(newLeft), top: Math.round(newTop) });
            }
        });
    }

    /* =======================================================================
       把播放器（那颗圆球）夹回视口内
       -----------------------------------------------------------------------
       圆球的位置是拖拽时写死的 left/top 绝对像素。窗口变小、改缩放、
       或者从大屏拖到小屏之后，圆球可能整颗落到视口外面 —— 那时既看不见、
       也点不到，播放器就「消失」了。窗口尺寸变化时统一夹一次。
       ======================================================================= */
    function keepPlayerInView() {
        var r = root.getBoundingClientRect();
        var vw = window.innerWidth, vh = window.innerHeight;
        if (!r.width || !r.height || !vw || !vh) return;
        var nl = Math.min(Math.max(EDGE, r.left), Math.max(EDGE, vw - r.width - EDGE));
        var nt = Math.min(Math.max(EDGE, r.top), Math.max(EDGE, vh - r.height - EDGE));
        if (Math.abs(nl - r.left) < 0.5 && Math.abs(nt - r.top) < 0.5) return;
        /* 用 left/top 表达，清掉 right/bottom，避免两套定位互相打架 */
        root.style.right = 'auto';
        root.style.bottom = 'auto';
        root.style.left = nl + 'px';
        root.style.top = nt + 'px';
        log('dock', '窗口变化，播放器已夹回视口内', {
            from: { left: Math.round(r.left), top: Math.round(r.top) },
            to: { left: Math.round(nl), top: Math.round(nt) },
            view: { w: vw, h: vh }
        });
    }

    var resizeTimer = 0;
    window.addEventListener('resize', function () {
        /* 拖窗口时会连续触发，节流到 120ms */
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(function () {
            keepPlayerInView();
            if (open) ensurePanelVisible();
        }, 120);
    });
    // 横竖屏切换 / 视觉视口变化（移动端地址栏收缩）也算
    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', function () {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(function () {
                keepPlayerInView();
                if (open) ensurePanelVisible();
            }, 120);
        });
    }

    /* 点外面收起 */
    document.addEventListener('pointerdown', function (e) {
        if (!open) return;
        if (root.contains(e.target)) return;
        setOpen(false);
    });

    /* 跨页续播：离开页面前存一次（beforeunload 在移动端不一定触发，pagehide 更可靠）。
       ★ 先把 unloading 置上：卸载过程中浏览器会 pause 音频，那一脚不能被当成
         「用户主动暂停」，否则存下来的就是「没在播」，下次就不续播了。 */
    window.addEventListener('pagehide', function () { unloading = true; saveResume(); });
    window.addEventListener('beforeunload', function () { unloading = true; saveResume(); });
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') saveResume();
    });

    /* 时间打点：日志里带上「距 DOMContentLoaded 多少毫秒」，
       用户反馈「页面渲染完到播放器出现 / 续播开始要 5~6 秒」时，
       导一份日志就能看出是哪一段慢，不用猜。
       ★ 同时把 DCL 的绝对值也写出来：日志里的时间戳是相对 navigationStart 的，
       只有知道 DCL 在哪，才能算出「某件事是在 DCL 之后多久」。 */
    function sinceDcl() {
        try {
            var t = performance.getEntriesByType('navigation')[0];
            if (t && t.domContentLoadedEventEnd) {
                return Math.round(performance.now() - t.domContentLoadedEventEnd) + 'ms（DCL ' +
                       Math.round(t.domContentLoadedEventEnd) + 'ms）';
            }
        } catch (e) { /* 忽略 */ }
        return '?';
    }

    /* 初始状态 */
    log('boot', '播放器初始化', {
        ver: (window.__bomGM && window.__bomGM.ver) || '',
        hasGM: !!(window.__bomGM && window.__bomGM.hasGM),
        grants: (window.__bomGM && window.__bomGM.grants) || '(无 __bomGM)',
        vw: window.innerWidth, vh: window.innerHeight,
        sinceDcl: sinceDcl()
    });
    loadLib();
    /* ★ 预热音频库：库里存了几百 MB 时，首次 indexedDB.open 需要好几秒
       （要读库的元数据）。以前要等到 tryResume 里第一次 dbGet 才去打开，
       那几秒全算在「续播慢」上。现在页面一初始化就开始打开，和后面的事并行。 */
    try { dbOpen(); } catch (e) { /* 忽略 */ }
    loadGlobalMode();
    /* 启动就问一句：谁在播？拿到它的位置，用户立刻点播放也能接着放。 */
    try { if (BOM_BC) BOM_BC.postMessage({ t: 'ping', id: BOM_TAB }); } catch (e) { /* 忽略 */ }
    syncPlaylist();
    applyModeButton();
    setOpen(false);
    syncPlaying(false);
    /* ★ 跨页续播：新页面加载后自动接上上次那首（进度也摆回去）。
       ★ 这里**直接调用**，不再用 setTimeout 排队。
         上一版排了 260ms，结果用户日志里 boot(47.498) 到「读到状态」(52.658)
         隔了 5 秒 —— 那不是这段代码慢，是主线程被页面自己的脚本占住，
         定时器回调只能排队等。直接调用的好处是它先跑起来，
         后面的 dbGet 是异步的，不会跟着主线程一起卡。 */
    var resumed = false;
    try {
        /* ★ 必须把返回值写回 resumed：下面那段「没有可恢复的」兜底靠它判断，
           写成局部变量会让兜底永远执行，把刚恢复的标题又覆盖成 playlist[0]。 */
        resumed = tryResume();
        log('resume', '恢复结果', { resumed: resumed, queue: queue.length, lib: lib.length, sinceDcl: sinceDcl() });
    } catch (e) { log('resume', '恢复异常', { msg: String(e && e.message) }); }
    /* 只由上面那个 700ms 的延迟调用负责恢复，不要重复调用：
       重复会 revoke 掉前一次的 blob URL（audio 立刻 error 4），
       而且两次 switchTitle 会让标题卡在滑出状态（看起来是空的）。 */
    if (!resumed && playlist.length) {
        // 没有可恢复的，就恢复列表显示（不自动播放，避开自动播放策略）
        var span0 = elTitle.firstElementChild;
        if (span0) span0.textContent = trackTitle(playlist[0]);
        elSub.textContent = '1 / ' + playlist.length + (playlist[0].artist ? ' · ' + playlist[0].artist : '');
        curCues = parseLrc(playlist[0].lrc || '');
    }

    /* 暴露给后续注入用（在 userscript 里会被换成模块导出） */
    window.__bomPlayer = {
        addFiles: addFiles,
        /* 设置面板里的「音乐库」入口 */
        openLib: openLib,
        open: function () { setOpen(true); },
        close: function () { setOpen(false); },
        /* 调试/注入用：改完标题后手动触发跑马灯测量 */
        refreshTitle: setupTitleMarquee,
        /* 调试用：按歌 id 直接载入并播放某一首（排查「某首歌播不了」时省得手点） */
        playById: function (id) {
            var at = -1;
            for (var i = 0; i < lib.length; i++) if (lib[i].id === id) { at = i; break; }
            if (at < 0) return false;
            syncPlaylist('');
            loadTrack(at, true);
            return true;
        },
        /* 调试用：暂停 / 继续（和点播放键走同一条路径，暂停意图也照常记录） */
        pause: function () {
            try { if (audio) audio.pause(); } catch (e) { /* 忽略 */ }
            return true;
        },
        /* 调试用：当前队列与当前曲目 */
        state: function () {
            return {
                index: index, len: playlist.length,
                title: trackTitle(playlist[index]),
                playing: isPlaying,
                /* 当前播放位置：排查「先从头播一下再跳回去」时用它 */
                t: audio ? Math.round((audio.currentTime || 0) * 10) / 10 : 0,
                cached: playlist[index] ? !!playlist[index].cached : null,
                unplayable: playlist[index] ? !!playlist[index].unplayable : null
            };
        }
    };
})();
