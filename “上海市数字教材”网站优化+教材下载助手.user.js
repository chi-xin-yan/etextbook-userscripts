// ==UserScript==
// @name         “上海市数字教材”网站优化+教材下载助手
// @namespace    上海市数字教材PDF下载
// @version      1.20.8
// @description  让上海市数字教材书架再次打开更快，并标示教材上架日期；可从书架或阅读器下载整本教材 PDF，查看下载进度并在下载中取消。文件名自动包含教材名称、ISBN 和版本日期。
// @author       池心砚
// @match        https://sh.etextbook.cn/*
// @grant        GM_xmlhttpRequest
// @connect      appsupport.sh-genius.cn
// @connect      rz.szjx.ai-study.net
// @connect      operator-api.sh-genius.cn
// @connect      cdn.sh-genius.cn
// @connect      sh-genius-web-file-prod.oss-cn-shanghai.aliyuncs.com
// @updateURL    https://raw.githubusercontent.com/chi-xin-yan/etextbook-download-userscripts/main/%E2%80%9C%E4%B8%8A%E6%B5%B7%E5%B8%82%E6%95%B0%E5%AD%97%E6%95%99%E6%9D%90%E2%80%9D%E7%BD%91%E7%AB%99%E4%BC%98%E5%8C%96%2B%E6%95%99%E6%9D%90%E4%B8%8B%E8%BD%BD%E5%8A%A9%E6%89%8B.user.js
// @downloadURL  https://raw.githubusercontent.com/chi-xin-yan/etextbook-download-userscripts/main/%E2%80%9C%E4%B8%8A%E6%B5%B7%E5%B8%82%E6%95%B0%E5%AD%97%E6%95%99%E6%9D%90%E2%80%9D%E7%BD%91%E7%AB%99%E4%BC%98%E5%8C%96%2B%E6%95%99%E6%9D%90%E4%B8%8B%E8%BD%BD%E5%8A%A9%E6%89%8B.user.js
// @run-at       document-start
// ==/UserScript==

(function () {
    'use strict';

    var VERSION = '1.20.8';
    var API = 'https://appsupport.sh-genius.cn';
    var APP_ID = 'Cm898ZMkxo7OlBlO';
    var SECURITY_KEY = 'e3YCNDTCzmB6fvRC';
    var CLIENT_ID = '8VCcsxC1a9c7q4fwCI';
    var AUTH_SECRET = '99ePpkU8PceXdndRXtDSngMq5hrQba';
    var IV_STR = '1234567887654321';

    // 双通道日志：脚本沙箱的 console 与页面主世界 console 是两个对象，调试面板
    // 只能看到主世界侧——单通道 console.log 在沙箱内会被吞掉。
    // 通道① 沙箱 console 照发；通道② 动态 <script> 逃逸到主世界。
    var LOG_PREFIX = '[上海教材 v' + VERSION + '] ';
    // @run-at document-start 早于调试面板挂 console 的时机，早期日志会被忽略
    // （只显示挂载后发生的新日志）。故先缓冲，待 DOMContentLoaded 后回放一遍。
    var logBuffer = [];
    var logFlushed = false;
    function emitNow(kind, parts) {
        try { console[kind].apply(console, parts); } catch (e) {}
        try {
            var sc = document.createElement('script');
            sc.textContent = 'console["' + kind + '"].apply(console,' +
                JSON.stringify(parts).replace(/</g, '\\u003c') + ');';
            (document.head || document.documentElement).appendChild(sc);
            setTimeout(function () { sc.remove(); }, 0);
        } catch (e2) {}
    }
    function emit(kind, parts) {
        if (!logFlushed) { logBuffer.push([kind, parts]); return; }
        emitNow(kind, parts);
    }
    function flushLogs() {
        logFlushed = true;
        var buf = logBuffer.slice();
        logBuffer.length = 0;
        // 回放时加标记，避免与卸载前已发出的重复混淆
        if (buf.length) emitNow('log', [LOG_PREFIX + '（以下 ' + buf.length + ' 条为脚本启动阶段的缓冲日志）']);
        buf.forEach(function (it) { emitNow(it[0], it[1]); });
        setTimeout(function () {
            if (logBuffer.length) { var b2 = logBuffer.slice(); logBuffer.length = 0; emitNow('log', [LOG_PREFIX + '（补发 ' + b2.length + ' 条）']); b2.forEach(function (it) { emitNow(it[0], it[1]); }); }
        }, 1500);
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { setTimeout(flushLogs, 300); });
    } else {
        setTimeout(flushLogs, 300);
    }
    function log(msg) { emit('log', [LOG_PREFIX + msg]); }
    function logErr(msg, e) { emit('error', [LOG_PREFIX + msg + (e && e.message ? '：' + e.message : '')]); }

    // ===== CHINESEALL_TOKEN 捕获（document-start 装钩子）=====
    // 页面发请求时经 setRequestHeader 带存活 token；localStorage 里的
    // token3 可能因轮换失效（code 998），运行时捕获值最可靠。
    var liveToken = null;
    (function installCapture() {
        try {
            var XHR = XMLHttpRequest.prototype;
            var osrh = XHR.setRequestHeader;
            XHR.setRequestHeader = function (name, value) {
                try { if (name === 'CHINESEALL_TOKEN' && value) liveToken = value; } catch (e) {}
                return osrh.apply(this, arguments);
            };
        } catch (e) { logErr('捕获钩子安装失败', e); }
    })();

    // ===== MD5 =====
    function md5hex(str) {
        function rl(n, c) { return (n << c) | (n >>> (32 - c)); }
        function ad(x, y) { var l = (x & 0xFFFF) + (y & 0xFFFF), m = (x >> 16) + (y >> 16) + (l >> 16); return (m << 16) | (l & 0xFFFF); }
        function cmn(q, a, b, x, s, t) { return ad(rl(ad(ad(a, q), ad(x, t)), s), b); }
        function ff(a, b, c, d, x, s, t) { return cmn((b & c) | (~b & d), a, b, x, s, t); }
        function gg(a, b, c, d, x, s, t) { return cmn((b & d) | (c & ~d), a, b, x, s, t); }
        function hh(a, b, c, d, x, s, t) { return cmn(b ^ c ^ d, a, b, x, s, t); }
        function ii(a, b, c, d, x, s, t) { return cmn(c ^ (b | ~d), a, b, x, s, t); }
        var utf = unescape(encodeURIComponent(str));
        var bytes = []; for (var i = 0; i < utf.length; i++) bytes.push(utf.charCodeAt(i) & 0xFF);
        bytes.push(0x80);
        while (bytes.length % 64 !== 56) bytes.push(0);
        var bl = utf.length * 8;
        bytes.push(bl & 0xFF, (bl >>> 8) & 0xFF, (bl >>> 16) & 0xFF, (bl >>> 24) & 0xFF, 0, 0, 0, 0);
        var x = []; for (i = 0; i < bytes.length; i += 4) x[i >> 2] = bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24);
        var a = 1732584193, b = -271733879, c = -1732584194, d = 271733878;
        for (i = 0; i < x.length; i += 16) {
            var oa = a, ob = b, oc = c, od = d;
            a = ff(a, b, c, d, x[i], 7, -680876936); d = ff(d, a, b, c, x[i + 1], 12, -389564586); c = ff(c, d, a, b, x[i + 2], 17, 606105819); b = ff(b, c, d, a, x[i + 3], 22, -1044525330);
            a = ff(a, b, c, d, x[i + 4], 7, -176418897); d = ff(d, a, b, c, x[i + 5], 12, 1200080426); c = ff(c, d, a, b, x[i + 6], 17, -1473231341); b = ff(b, c, d, a, x[i + 7], 22, -45705983);
            a = ff(a, b, c, d, x[i + 8], 7, 1770035416); d = ff(d, a, b, c, x[i + 9], 12, -1958414417); c = ff(c, d, a, b, x[i + 10], 17, -42063); b = ff(b, c, d, a, x[i + 11], 22, -1990404162);
            a = ff(a, b, c, d, x[i + 12], 7, 1804603682); d = ff(d, a, b, c, x[i + 13], 12, -40341101); c = ff(c, d, a, b, x[i + 14], 17, -1502002290); b = ff(b, c, d, a, x[i + 15], 22, 1236535329);
            a = gg(a, b, c, d, x[i + 1], 5, -165796510); d = gg(d, a, b, c, x[i + 6], 9, -1069501632); c = gg(c, d, a, b, x[i + 11], 14, 643717713); b = gg(b, c, d, a, x[i], 20, -373897302);
            a = gg(a, b, c, d, x[i + 5], 5, -701558691); d = gg(d, a, b, c, x[i + 10], 9, 38016083); c = gg(c, d, a, b, x[i + 15], 14, -660478335); b = gg(b, c, d, a, x[i + 4], 20, -405537848);
            a = gg(a, b, c, d, x[i + 9], 5, 568446438); d = gg(d, a, b, c, x[i + 14], 9, -1019803690); c = gg(c, d, a, b, x[i + 3], 14, -187363961); b = gg(b, c, d, a, x[i + 8], 20, 1163531501);
            a = gg(a, b, c, d, x[i + 13], 5, -1444681467); d = gg(d, a, b, c, x[i + 2], 9, -51403784); c = gg(c, d, a, b, x[i + 7], 14, 1735328473); b = gg(b, c, d, a, x[i + 12], 20, -1926607734);
            a = hh(a, b, c, d, x[i + 5], 4, -378558); d = hh(d, a, b, c, x[i + 8], 11, -2022574463); c = hh(c, d, a, b, x[i + 11], 16, 1839030562); b = hh(b, c, d, a, x[i + 14], 23, -35309556);
            a = hh(a, b, c, d, x[i + 1], 4, -1530992060); d = hh(d, a, b, c, x[i + 4], 11, 1272893353); c = hh(c, d, a, b, x[i + 7], 16, -155497632); b = hh(b, c, d, a, x[i + 10], 23, -1094730640);
            a = hh(a, b, c, d, x[i + 13], 4, 681279174); d = hh(d, a, b, c, x[i], 11, -358537222); c = hh(c, d, a, b, x[i + 3], 16, -722521979); b = hh(b, c, d, a, x[i + 6], 23, 76029189);
            a = hh(a, b, c, d, x[i + 9], 4, -640364487); d = hh(d, a, b, c, x[i + 12], 11, -421815835); c = hh(c, d, a, b, x[i + 15], 16, 530742520); b = hh(b, c, d, a, x[i + 2], 23, -995338651);
            a = ii(a, b, c, d, x[i], 6, -198630844); d = ii(d, a, b, c, x[i + 7], 10, 1126891415); c = ii(c, d, a, b, x[i + 14], 15, -1416354905); b = ii(b, c, d, a, x[i + 5], 21, -57434055);
            a = ii(a, b, c, d, x[i + 12], 6, 1700485571); d = ii(d, a, b, c, x[i + 3], 10, -1894986606); c = ii(c, d, a, b, x[i + 10], 15, -1051523); b = ii(b, c, d, a, x[i + 1], 21, -2054922799);
            a = ii(a, b, c, d, x[i + 8], 6, 1873313359); d = ii(d, a, b, c, x[i + 15], 10, -30611744); c = ii(c, d, a, b, x[i + 6], 15, -1560198380); b = ii(b, c, d, a, x[i + 13], 21, 1309151649);
            a = ii(a, b, c, d, x[i + 4], 6, -145523070); d = ii(d, a, b, c, x[i + 11], 10, -1120210379); c = ii(c, d, a, b, x[i + 2], 15, 718787259); b = ii(b, c, d, a, x[i + 9], 21, -343485551);
            a = ad(a, oa); b = ad(b, ob); c = ad(c, oc); d = ad(d, od);
        }
        var h = ''; var arrs = [a, b, c, d];
        for (i = 0; i < 4; i++) { var arr = arrs[i]; for (var j = 0; j < 4; j++) { h += ('0' + ((arr >>> (j * 8)) & 0xFF).toString(16)).slice(-2); } }
        return h;
    }

    // ===== token 管理 =====
    // 业务 API 凭证（CHINESEALL_TOKEN）：eden token 优先，其次页面捕获值，最后 localStorage.user_token。
    // 注意：localStorage.token3 不是这个凭证（它只用于 Edu-Proxy-Token 头）。
    function getToken3() {
        if (edenToken) return edenToken;
        if (liveToken) return liveToken;
        try { return localStorage.getItem('user_token') || ''; } catch (e) { return ''; }
    }
    // idToken：从地址栏 ?token= 取（base64 包裹的 JSON，站点 created 钩子同样如此解析），
    // localStorage.idToken 兜底。二者是同一数据源，无新鲜度差异。
    function getIdToken() {
        try {
            var m = location.search.match(/[?&]token=([^&]+)/);
            if (m) {
                var dec;
                try { dec = decodeURIComponent(m[1]); } catch (e1) { dec = m[1]; }
                var j = null;
                try { j = JSON.parse(dec); }
                catch (e2) { try { j = JSON.parse(atob(dec)); } catch (e3) { j = null; } }
                if (j && j.idToken) return j.idToken;
            }
        } catch (e) {}
        try { return localStorage.getItem('idToken') || ''; } catch (e4) { return ''; }
    }
    function signedHeaders(token, path) {
        var ts = String(Date.now());
        var sign = md5hex('CHINESEALL_SIGN_EXP=' + ts + '&CHINESEALL_TOKEN=' + token +
            '&CONTEXT=' + path + '&SECURITY_KEY=' + SECURITY_KEY);
        return { 'CHINESEALL_TOKEN': token, 'CHINESEALL_SIGN': sign, 'CHINESEALL_SIGN_EXP': ts, 'APP_ID': APP_ID };
    }
    // ===== 传输层 =====
    // 一律走 GM_xmlhttpRequest：所访问域（appsupport / operator-api / cdn）响应均无
    // ACAO，页面原生 fetch 必被浏览器拦截。
    function gmGetRaw(url, headers, responseType, onprogress, tag) {
        return new Promise(function (resolve, reject) {
            if (typeof GM_xmlhttpRequest !== 'function') {
                reject(new Error('GM_xmlhttpRequest 不可用（脚本未在管理器沙箱中运行，或未授权）'));
                return;
            }
            var done = false;
            var h = GM_xmlhttpRequest({
                method: 'GET', url: url, headers: headers || {},
                responseType: responseType || 'text',
                timeout: 600000,
                onprogress: onprogress || null,
                onload: function (r) {
                    dlAbortFns[tag] = [];
                    if (tag && dlCancelFlags[tag]) { if (!done) { done = true; reject(cancelledErr()); } return; }
                    if (!done) { done = true; resolve(r); }
                },
                onerror: function (e) {
                    dlAbortFns[tag] = [];
                    if (!done) { done = true; reject(new Error('GM 网络错误')); }
                },
                ontimeout: function () {
                    dlAbortFns[tag] = [];
                    if (!done) { done = true; reject(new Error('GM 请求超时')); }
                }
            });
            // 取消句柄：abort 挂起中的请求并立即 reject（检查点兜底见 onload）
            if (tag) {
                (dlAbortFns[tag] = dlAbortFns[tag] || []).push(function () {
                    if (done) return;
                    done = true;
                    try { h.abort(); } catch (e) {}
                    reject(cancelledErr());
                });
            }
        });
    }
    function gmRequest(method, url, headers, body, responseType, onprogress) {
        if (method === 'GET') return gmGet(url, headers, responseType, onprogress);
        function gmPost() {
            return new Promise(function (resolve, reject) {
                var done = false;
                GM_xmlhttpRequest({
                    method: method, url: url, headers: headers || {},
                    data: body || null, responseType: responseType || 'text',
                    timeout: 600000, onprogress: onprogress || null,
                    onload: function (r) { if (!done) { done = true; resolve(r); } },
                    onerror: function () { if (!done) { done = true; reject(new Error('GM 网络错误')); } },
                    ontimeout: function () { if (!done) { done = true; reject(new Error('GM 请求超时')); } }
                });
            });
        }
        // POST 需带自定义头（Content-Type），必须走 GM 才能避免 CORS 预检
        return gmPost().then(function (r) {
            if (r.status >= 400) throw new Error('HTTP ' + r.status);
            return r;
        });
    }
    // 一律走 GM_xmlhttpRequest：所访问域（appsupport / operator-api / cdn）响应均无
    // ACAO，页面原生 fetch 必被浏览器拦截；不做"先 fetch 再回退"的无谓撞墙。
    function gmGet(url, headers, responseType, onprogress, tag) {
        return gmGetRaw(url, headers, responseType, onprogress, tag).then(function (r) {
            if (r.status >= 400 && r.status !== 206) throw new Error('HTTP ' + r.status);
            if (responseType === 'text' && typeof r.responseText !== 'string' && typeof r.response === 'string') {
                r.responseText = r.response;
            }
            return r;
        });
    }
    // ===== 下载取消（下载中再次点击按钮 = 取消）=====
    var dlCancelFlags = {};   // uuid → true（请求取消）
    var dlAbortFns = {};      // uuid → [abort 句柄]（挂起中的 GM 请求）
    var dlCancelReadyAt = {}; // uuid → 时间戳（此刻起才允许取消，防误触）
    var CANCEL_DELAY = 200;   // 下载开始后 0.2 秒内点击不取消
    function cancelReady(uuid) {
        var t = dlCancelReadyAt[uuid] || 0;
        return Date.now() >= t;
    }
    function cancelDownload(uuid) {
        dlCancelFlags[uuid] = true;
        (dlAbortFns[uuid] || []).forEach(function (f) { try { f(); } catch (e) {} });
        dlAbortFns[uuid] = [];
    }
    function isCancelled(uuid) { return !!dlCancelFlags[uuid]; }
    function cancelledErr() { var e = new Error('已取消'); e.__cancelled = true; return e; }

    // ===== 全局段并发闸门 =====
    // 多本书同时下载时，所有在途段请求合计不超过 SEG_CONC_TOTAL（单本仍有 CONC 上限）。
    // acquireSegSlot 返回释放函数——计数与释放在同一函数内配对，避免两端失配。
    // 等槽位期间若该书被取消则立即拒绝，避免所有书都取消后仍空等死锁。
    var SEG_CONC_TOTAL = 16;
    var dlSegInFlight = 0;
    function acquireSegSlot(tag) {
        return new Promise(function (resolve, reject) {
            (function check() {
                if (tag && dlCancelFlags[tag]) { reject(cancelledErr()); return; }
                if (dlSegInFlight < SEG_CONC_TOTAL) {
                    dlSegInFlight++;
                    var released = false;
                    resolve(function () {           // 释放函数（幂等）
                        if (!released) { released = true; dlSegInFlight--; }
                    });
                    return;
                }
                setTimeout(check, 40);
            })();
        });
    }

    // ===== 禁用站点的 resize 重排（主世界，document-start 注入）=====
    // 站点响应式本就粗糙：index.html 内联脚本用 window.onresize = initFontSize
    // 按 innerWidth 重算根字号（rem 基准）导致整页重排，阅读器页另有
    // $(window).resize(resizeViewport) 重建书本排版。两者都无适配价值（旋转屏反而
    // 错乱），故一律吞掉：resize 回调不执行，onresize 赋值被吸收。
    function shZoomGuardCode() {
        if (window.__shZoomGuard) return;
        window.__shZoomGuard = true;
        // ① addEventListener('resize', fn) 注册的监听一律丢弃
        var origAEL = window.addEventListener;
        window.addEventListener = function (type, fn, opts) {
            if (type === 'resize') return;
            return origAEL.call(this, type, fn, opts);
        };
        // ② window.onresize = fn 被吸收（站点 initFontSize 走这条）
        try {
            Object.defineProperty(window, 'onresize', {
                configurable: true,
                get: function () { return null; },
                set: function () {}
            });
        } catch (e) {}
        // ③ 直接触发的 resize 事件也不再向下派发（防御性）
        origAEL.call(window, 'resize', function (ev) {
            ev.stopImmediatePropagation();
        }, true);
    }

    // ===== 主世界书单拦截器（document-start 逃逸注入）=====
    // 页面每次加载都会请求书单 JSON（慢网约 10 秒）。本拦截器换壳
    // window.XMLHttpRequest：缓存有效（7 天）时短路伪造响应，页面直接渲染；
    // 缓存无效则放行真实请求，响应到达时写入缓存。
    // 页面消费细节：axios 走 onreadystatechange + responseText；code 0/1 放行，
    // code 500 会触发 localStorage.clear()，故这类响应绝不能缓存。
    function shInterceptorCode() {
        if (window.__shInterceptorInstalled) return;
        window.__shInterceptorInstalled = true;
        var TARGET_HOST = 'appsupport.sh-genius.cn';
        var TARGET_PATH = '/teaching/api/v1/usebook/web/bookcase';
        var CK = 'sh_bookcase_cache_v1';
        var TTL = 7 * 24 * 3600 * 1000;   // 7 天
        // 查重：UUID 重复只保留第一个。读、写两条路径都必须查重——
        // 只在写入时查重的话，命中旧缓存时页面仍会渲染重复条目。
        function dedupBody(body) {
            try {
                var j = JSON.parse(body);
                if (j && (j.code === 0 || j.code === 1) && Array.isArray(j.data) && j.data.length) {
                    var seen = {}, uniq = [], changed = false;
                    for (var i = 0; i < j.data.length; i++) {
                        var b = j.data[i], u = b && b.uuid;
                        if (u && !seen[u]) { seen[u] = true; uniq.push(b); }
                        else if (u) { changed = true; }
                    }
                    if (changed) {
                        j.data = uniq;
                        return JSON.stringify(j);
                    }
                }
            } catch (e) {}
            return body;
        }
        function readCache() {
            try {
                var c = JSON.parse(localStorage.getItem(CK) || 'null');
                if (c && Date.now() - c.t < TTL && typeof c.body === 'string') {
                    var body = dedupBody(c.body);
                    if (body !== c.body) {
                        // 旧缓存未查重：就地升级（同一时间戳，不延长有效期）
                        try { localStorage.setItem(CK, JSON.stringify({ t: c.t, body: body })); } catch (e) {}
                    }
                    return body;
                }
                if (c) localStorage.removeItem(CK);   // 过期：删除旧缓存（用户要求）
                return null;
            } catch (e) { return null; }
        }
        function saveCache(body) {
            // 只缓存合法包裹对象（code 0/1 且 data 非空数组）；code 500 绝不能缓存
            // （页面拦截器 case 500 会 localStorage.clear() 连坐清掉本缓存）
            try {
                var j = JSON.parse(body);
                if (j && (j.code === 0 || j.code === 1) && Array.isArray(j.data) && j.data.length) {
                    var dedupedBody = dedupBody(body);
                    localStorage.setItem(CK, JSON.stringify({ t: Date.now(), body: dedupedBody }));
                    return dedupedBody;
                }
            } catch (e) {}
            return null;
        }
        function isTarget(url) {
            return typeof url === 'string' &&
                url.indexOf(TARGET_HOST) !== -1 && url.indexOf(TARGET_PATH) !== -1;
        }
        var NativeXHR = window.XMLHttpRequest;
        function FakeXHR() {
            var self = this, real = new NativeXHR();   // 内部真实 XHR，供转发
            var fakeListeners = {};                    // 伪造模式下的 addEventListener 注册表
            this.readyState = 0; this.status = 0; this.statusText = '';
            this.responseText = ''; this.response = ''; this.responseURL = '';
            this.onreadystatechange = this.onabort = this.onerror = this.ontimeout = null;
            this.onload = this.onprogress = this.onloadend = null;
            // 属性代理：页面（axios adapter 等）设置在壳上的配置必须同步给真实 XHR，
            // 否则转发请求会丢配置（responseType 丢失会让页面拿到错误类型 → 解析失败）
            this._faked = false;
            ['timeout', 'withCredentials', 'responseType', 'upload'].forEach(function (k) {
                var v = real[k];
                try {
                    Object.defineProperty(self, k, {
                        configurable: true,
                        get: function () { return (k === 'upload') ? real.upload : v; },
                        set: function (nv) {
                            v = nv;
                            try { if (real && real[k] !== undefined) real[k] = nv; } catch (e) {}
                        }
                    });
                } catch (e) {}
            });
            this.open = function (m, u) {
                self._m = String(m).toUpperCase(); self._u = String(u);
                self._target = (self._m === 'GET') && isTarget(self._u);
                return real.open.apply(real, arguments);   // open 无副作用（send 才上网络）
            };
            this.setRequestHeader = function (k, v) { try { real.setRequestHeader(k, v); } catch (e) {} };
            this.getAllResponseHeaders = function () { return real.getAllResponseHeaders(); };
            this.getResponseHeader = function (k) { return real.getResponseHeader(k); };
            this.abort = function () { if (!self._faked) real.abort(); };
            // addEventListener/removeEventListener：页面其他代码（如 jQuery/xhr 事件风格）
            // 可能用事件监听而非 onxxx 属性——伪造模式下积攒到注册表，转发模式直接透传
            this.addEventListener = function (type, fn) {
                if (self._faked) { (fakeListeners[type] = fakeListeners[type] || []).push(fn); return; }
                if (real.addEventListener) return real.addEventListener(type, fn);
            };
            this.removeEventListener = function (type, fn) {
                if (self._faked) {
                    var a = fakeListeners[type] || [];
                    var i = a.indexOf(fn); if (i > -1) a.splice(i, 1);
                    return;
                }
                if (real.removeEventListener) return real.removeEventListener(type, fn);
            };
            // onxxx 处理器：伪造模式下由 self 持有；转发模式下同步给 real（页面在 send 前
            // 赋值，或 send 后赋值都要生效——用属性 setter 双向同步）
            ['onprogress', 'onload', 'onerror', 'onabort', 'ontimeout', 'onloadend'].forEach(function (k) {
                var v = null;
                Object.defineProperty(self, k, {
                    configurable: true,
                    get: function () { return v; },
                    set: function (fn) {
                        v = fn;
                        try {
                            if (real && real[k] !== undefined) real[k] = (self._faked ? null : fn);
                        } catch (e) {}
                    }
                });
            });
            this.send = function (body) {
                if (!self._target) return real.send.apply(real, arguments);   // 非目标：全转发
                var cached = readCache();
                if (cached) {
                    // 短路伪造：不发网络请求，异步派发一次 onreadystatechange
                    self._faked = true;
                    self.readyState = 4; self.status = 200; self.statusText = 'OK';
                    self.responseText = cached; self.response = cached; self.responseURL = self._u;
                    setTimeout(function () {
                        var f = self.onreadystatechange;
                        if (typeof f === 'function') f.call(self);
                        (fakeListeners['readystatechange'] || []).slice().forEach(function (fn) {
                            try { fn.call(self, { type: 'readystatechange', target: self }); } catch (e) {}
                        });
                        var fl = self.onload;
                        if (typeof fl === 'function') fl.call(self, { type: 'load', target: self });
                        (fakeListeners['load'] || []).slice().forEach(function (fn) {
                            try { fn.call(self, { type: 'load', target: self }); } catch (e) {}
                        });
                        var fe = self.onloadend;
                        if (typeof fe === 'function') fe.call(self, { type: 'loadend', target: self });
                        (fakeListeners['loadend'] || []).slice().forEach(function (fn) {
                            try { fn.call(self, { type: 'loadend', target: self }); } catch (e) {}
                        });
                    }, 0);
                    return;                                   // 绝不调 real.send
                }
                // 放行真实请求，到达时顺带写缓存（镜像 real 状态到壳后回调页面 handler）
                real.onreadystatechange = function () {
                    var body = real.responseText;
                    if (real.readyState === 4 && real.status === 200) {
                        // 查重后写缓存，并把查重后的响应体交给页面（页面与下载数据一致）
                        try { var ded = saveCache(real.responseText); if (ded) body = ded; } catch (e) {}
                    }
                    self.readyState = real.readyState; self.status = real.status;
                    self.statusText = real.statusText; self.responseText = body;
                    self.response = body; self.responseURL = real.responseURL;
                    var f = self.onreadystatechange;
                    if (typeof f === 'function') f.call(self);
                };
                real.send(body || null);
            };
        }
        FakeXHR.UNSENT = 0; FakeXHR.OPENED = 1; FakeXHR.HEADERS_RECEIVED = 2;
        FakeXHR.LOADING = 3; FakeXHR.DONE = 4;
        window.XMLHttpRequest = FakeXHR;
    }
    (function installInterceptor() {
        try {
            var sc = document.createElement('script');
            sc.textContent = '(' + shInterceptorCode.toString() + ')();';
            (document.head || document.documentElement).appendChild(sc);
            setTimeout(function () { sc.remove(); }, 0);
        } catch (e) { logErr('书单拦截器安装失败', e); }
    })();

    (function installZoomGuard() {
        try {
            var sc = document.createElement('script');
            sc.textContent = '(' + shZoomGuardCode.toString() + ')();';
            (document.head || document.documentElement).appendChild(sc);
            setTimeout(function () { sc.remove(); }, 0);
        } catch (e) { logErr('缩放守卫安装失败', e); }
    })();

    // ===== token 链路 =====
    // 业务 API 用的 CHINESEALL_TOKEN 不是 localStorage.token3，而是经 edu_id 换来的 eden token：
    //   ① GET  /proxy/accessToken      (clientId + idToken + signature md5) → data.accessToken = token3
    //   ② GET  /proxy/api/profile      头 Edu-Proxy-Token: token3          → data.edu_id
    //   ③ POST /ucenter/auth/token/exchange  body = 纯 edu_id 字符串（非 JSON 对象！）
    //                                 → 响应根 e.token（172，前缀 SXVwcVBFK1o1…）← 业务 API 凭证
    //   ④ GET  /usebook/web/bookcase   CHINESEALL_TOKEN: eden token + 三件套签名 → code:1 / 1432 本 ✓
    var refreshing = null;
    var edenToken = null;   // 业务 API 凭证（内存缓存）
    function apiPost(url, headers, body, tag) {
        return new Promise(function (resolve, reject) {
            var done = false;
            GM_xmlhttpRequest({
                method: 'POST', url: url, headers: headers || {}, data: body,
                timeout: 600000,
                onload: function (r) {
                    if (tag) dlAbortFns[tag] = [];
                    if (tag && dlCancelFlags[tag]) { if (!done) { done = true; reject(cancelledErr()); } return; }
                    if (!done) { done = true; resolve(r); }
                },
                onerror: function () {
                    if (tag) dlAbortFns[tag] = [];
                    if (!done) { done = true; reject(new Error('GM 网络错误')); }
                },
                ontimeout: function () {
                    if (tag) dlAbortFns[tag] = [];
                    if (!done) { done = true; reject(new Error('GM 超时')); }
                }
            });
            if (tag) {
                (dlAbortFns[tag] = dlAbortFns[tag] || []).push(function () {
                    if (done) return;
                    done = true;
                    try { h.abort(); } catch (e) {}
                    reject(cancelledErr());
                });
            }
        });
    }
    function getFreshToken(tag) {
        if (refreshing) return refreshing;
        var idToken = getIdToken();
        if (!idToken) {
            refreshing = Promise.reject(new Error('无 idToken：请从登录链接进入本站'));
            refreshing.catch(function(){}); return refreshing;
        }
        var sig = md5hex(CLIENT_ID + ':' + idToken + ':' + AUTH_SECRET);
        var url = 'https://rz.szjx.ai-study.net/proxy/accessToken?clientId=' + encodeURIComponent(CLIENT_ID) +
                  '&idToken=' + encodeURIComponent(idToken) + '&signature=' + sig;
        log('① GET /proxy/accessToken…');
        // tag：三阶段纳入取消体系（发起该次换新的下载取消时 abort 三阶段）。
        // refreshing 是全局单例：等待者（其他书）的取消只置标志，待链路结束后
        // 由各书自己的检查点终止（罕见并发场景的折衷）。
        refreshing = gmGet(url, { 'Accept': 'application/json' }, null, null, tag).then(function (r) {
            if (tag && isCancelled(tag)) throw cancelledErr();
            var j = JSON.parse(r.responseText);
            var t3 = (j.data && j.data.accessToken) || j.accessToken;
            if (!t3) throw new Error('① 交换未返回 accessToken：' + JSON.stringify(j).slice(0, 80));
            try { localStorage.setItem('token3', t3); } catch (e) {}
            log('① token3 获取成功');
            // ② 用 token3 取 edu_id
            log('② GET /proxy/api/profile…');
            return gmGet('https://rz.szjx.ai-study.net/proxy/api/profile',
                { 'Edu-Proxy-Token': t3, 'Accept': 'application/json' }, null, null, tag).then(function (r2) {
                if (tag && isCancelled(tag)) throw cancelledErr();
                var j2 = JSON.parse(r2.responseText);
                var edu = j2.data && j2.data.edu_id;
                if (!edu) throw new Error('② profile 未返回 edu_id：' + JSON.stringify(j2).slice(0, 80));
                log('② edu_id 获取成功');
                // ③ body 必须是纯 edu_id 字符串（JSON 对象会被拒：1500 数据无效）
                log('③ POST /ucenter/auth/token/exchange…');
                return apiPost('https://operator-api.sh-genius.cn/ucenter/auth/token/exchange',
                    { 'Content-Type': 'application/json;charset=UTF-8', 'Accept': 'application/json, text/plain, */*' },
                    edu, tag).then(function (r3) {
                    if (tag && isCancelled(tag)) throw cancelledErr();
                    var j3 = JSON.parse(r3.responseText);
                    var tok = j3.token || j3.accessToken || (j3.data && (j3.data.token || j3.data.accessToken));
                    if (!tok) throw new Error('③ eden 交换失败：' + JSON.stringify(j3).slice(0, 80));
                    edenToken = tok;
                    try { localStorage.setItem('user_token', tok); } catch (e) {}
                    refreshing = null;
                    log('③ eden token 获取成功（业务 API 凭证）');
                    return tok;
                });
            });
        }, function (e) {
            refreshing = null;
            logErr('① 交换请求失败', e);
            throw e;
        });
        return refreshing;
    }
    // 带 token 的签名 GET：失败且疑似鉴权问题时自动换新 token 重试一次
    function apiGet(path, onprogress, tag) {
        var token = getToken3();
        if (!token) return getFreshToken(tag).then(function (t) { return apiGet(path, onprogress, tag); });
        if (tag && isCancelled(tag)) return Promise.reject(cancelledErr());
        return gmGet(API + path, signedHeaders(token, path), 'text', onprogress, tag).then(function (r) {
            var j = JSON.parse(r.responseText);
            if (j.code !== 0 && j.code !== 1) {
                // 鉴权失效：换新 token 重试一次
                return getFreshToken(tag).then(function (fresh) {
                    return gmGet(API + path, signedHeaders(fresh, path), 'text', onprogress, tag).then(function (r2) {
                        var j2 = JSON.parse(r2.responseText);
                        if (j2.code !== 0 && j2.code !== 1) throw new Error('接口失败：' + JSON.stringify(j2).slice(0, 80));
                        return j2;
                    });
                });
            }
            return j;
        }, function (e) {
            if (e && e.__cancelled) throw e;
            return getFreshToken(tag).then(function (fresh) {
                return gmGet(API + path, signedHeaders(fresh, path), 'text', onprogress, tag).then(function (r2) {
                    var j2 = JSON.parse(r2.responseText);
                    if (j2.code !== 0 && j2.code !== 1) throw new Error('接口失败：' + JSON.stringify(j2).slice(0, 80));
                    return j2;
                });
            }, function (e2) { throw e2; });
        });
    }

    // ===== 书单缓存（localStorage，与主世界拦截器共享键 sh_bookcase_cache_v1）=====
    var BC_CACHE_KEY = 'sh_bookcase_cache_v1';
    var BC_CACHE_TTL = 7 * 24 * 3600 * 1000;   // 7 天
    var bookcase = null;
    // UUID 查重：重复上传的条目（uuid/md5 等全同）只保留第一个（用户要求）
    function dedupBookcase(list) {
        var seen = {}, out = [];
        for (var i = 0; i < list.length; i++) {
            var u = list[i] && list[i].uuid;
            if (u && !seen[u]) { seen[u] = true; out.push(list[i]); }
        }
        return out;
    }
    function readBookcaseCache() {
        // 有效返回查重后的 data 数组；无/过期 → 删除旧缓存并返回 null
        try {
            var c = JSON.parse(localStorage.getItem(BC_CACHE_KEY) || 'null');
            if (c && Date.now() - c.t < BC_CACHE_TTL && typeof c.body === 'string') {
                var j = JSON.parse(c.body);
                if (j && (j.code === 0 || j.code === 1) && Array.isArray(j.data))
                    return dedupBookcase(j.data);
                localStorage.removeItem(BC_CACHE_KEY);   // 结构损坏：删
                return null;
            }
            if (c) localStorage.removeItem(BC_CACHE_KEY);   // 过期：删（用户要求）
            return null;
        } catch (e) { return null; }
    }
    function saveBookcaseCacheFromData(dataArr) {
        // 沙箱兜底路径写缓存：构造与站点响应同构的包裹对象（页面伪造需要原文格式）
        try {
            var body = JSON.stringify({ code: 1, msg: '成功', data: dataArr });
            localStorage.setItem(BC_CACHE_KEY, JSON.stringify({ t: Date.now(), body: body }));
        } catch (e) {}
    }
    function waitForBookcaseCache(timeoutMs) {
        // 无缓存时等待页面侧书单写回（搭页面自身请求的便车），超时才自己请求
        return new Promise(function (resolve, reject) {
            var t0 = Date.now();
            var timer = setInterval(function () {
                var c = readBookcaseCache();
                if (c) { clearInterval(timer); resolve(c); }
                else if (Date.now() - t0 > timeoutMs) { clearInterval(timer); reject(new Error('等待书单缓存超时')); }
            }, 500);
        });
    }
    function getBookcase(tag) {
        if (bookcase) return Promise.resolve(bookcase);
        var cached = readBookcaseCache();
        if (cached) {
            bookcase = cached;
            log('书单已获取（localStorage 缓存）：' + bookcase.length + ' 本（查重后）');
            return Promise.resolve(bookcase);
        }
        // 无缓存：页面侧书单请求正在写回缓存的路上（搭便车轮询），超时才自己请求
        return waitForBookcaseCache(12000).then(function (list) {
            bookcase = list;
            log('书单已获取（页面请求搭车）：' + bookcase.length + ' 本（查重后）');
            return bookcase;
        }).catch(function () {
            return apiGet('/teaching/api/v1/usebook/web/bookcase', null, tag).then(function (j) {
                var data = dedupBookcase(j.data || []);
                saveBookcaseCacheFromData(data);   // GM 请求不经页面 XHR，拦截器看不到，须手动写缓存
                bookcase = data;
                log('书单已获取：' + bookcase.length + ' 本（查重后）');
                return bookcase;
            });
        });
    }
    function findBook(uuid) {
        return getBookcase(uuid).then(function (list) {
            if (isCancelled(uuid)) throw cancelledErr();
            var b = list.filter(function (x) { return x.uuid === uuid; })[0];
            if (!b) throw new Error('书单中未找到 uuid=' + uuid + ' 的书');
            return b;
        });
    }

    // ===== ZIP 范围读取（dcz 是标准 ZIP；CDN 支持 Range）=====
    function abToU8(buf) { return new Uint8Array(buf); }
    function rdU16(u8, p) { return u8[p] | (u8[p + 1] << 8); }
    function rdU32(u8, p) { return (u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16) | (u8[p + 3] << 24)) >>> 0; }
    // 在缓冲区末尾向前扫 EOCD（0x06054b50）
    function findEOCD(u8) {
        for (var i = u8.length - 22; i >= 0 && i >= u8.length - 66000; i--) {
            if (u8[i] === 0x50 && u8[i + 1] === 0x4b && u8[i + 2] === 0x05 && u8[i + 3] === 0x06) {
                return { count: rdU16(u8, i + 10), cdSize: rdU32(u8, i + 12), cdOffset: rdU32(u8, i + 16) };
            }
        }
        throw new Error('未找到 ZIP EOCD（Range 尾块不足或非标准 ZIP）');
    }
    // 遍历中央目录，返回 {name: {method, compSize, uncompSize, localOffset}}
    function parseCentralDir(u8, cdOffset, count) {
        var entries = {}, p = cdOffset;
        for (var i = 0; i < count; i++) {
            if (rdU32(u8, p) !== 0x02014b50) throw new Error('中央目录损坏 @条目' + i);
            var method = rdU16(u8, p + 10);
            var compSize = rdU32(u8, p + 20);
            var nameLen = rdU16(u8, p + 28);
            var extraLen = rdU16(u8, p + 30);
            var localOffset = rdU32(u8, p + 42);
            var name = '';
            for (var j = 0; j < nameLen; j++) name += String.fromCharCode(u8[p + 46 + j]);
            entries[name] = { method: method, compSize: compSize, localOffset: localOffset };
            p += 46 + nameLen + extraLen + rdU16(u8, p + 32);
        }
        return entries;
    }
    // 精确范围请求（正数区间）
    function gmRange(url, start, end, onprogress, tag) {
        // 负数 start = 后缀范围（RFC 7233）：bytes=-65536。
        // 不能写成 -65536--1——服务器会返回 416 Range Not Satisfiable。
        var rangeVal = (start < 0) ? ('bytes=' + start) : ('bytes=' + start + '-' + end);
        var headers = { 'Range': rangeVal };
        return gmGet(url, headers, 'arraybuffer', onprogress, tag).then(function (r) {
            if (r.status !== 206 && r.status !== 200) throw new Error('Range 请求失败 HTTP ' + r.status);
            return abToU8(r.response);
        });
    }
    // WebKit 的 'deflate' 是 zlib 包裹语义（RFC1950），ZIP 条目是 raw deflate，
    // 必须用 'deflate-raw'；不支持该格式时降级为手工加 zlib 包裹后用 'deflate'。
    function adler32(u8) {
        var a = 1, b = 0;
        for (var i = 0; i < u8.length; i++) {
            a = (a + u8[i]) % 65521;
            b = (b + a) % 65521;
        }
        return ((b << 16) | a) >>> 0;
    }
    function inflateAll(u8, expectedLen) {
        if (typeof DecompressionStream === 'undefined') {
            throw new Error('此浏览器不支持 DecompressionStream（需 Safari 16.4+）');
        }
        var fmt = 'deflate-raw';
        var payload = u8;
        try { new DecompressionStream('deflate-raw'); }
        catch (e) {
            // 无 deflate-raw：加 zlib 包裹（0x78 0x01 + adler32 大端）后用 'deflate'
            fmt = 'deflate';
            var ad = adler32(u8);
            var wrapped = new Uint8Array(u8.length + 6);
            wrapped[0] = 0x78; wrapped[1] = 0x01;
            wrapped.set(u8, 2);
            wrapped[wrapped.length - 4] = (ad >>> 24) & 0xFF;
            wrapped[wrapped.length - 3] = (ad >>> 16) & 0xFF;
            wrapped[wrapped.length - 2] = (ad >>> 8) & 0xFF;
            wrapped[wrapped.length - 1] = ad & 0xFF;
            payload = wrapped;
        }
        var ds = new DecompressionStream(fmt);
        var writer = ds.writable.getWriter();
        var reader = ds.readable.getReader();
        var out = new Uint8Array(expectedLen || u8.length * 4);
        var off = 0, done = false;
        var readLoop = (function readNext() {
            return reader.read().then(function (r) {
                if (r.done) { done = true; return; }
                if (off + r.value.length > out.length) {
                    // 预留不足：扩容 1.5 倍
                    var bigger = new Uint8Array(Math.ceil(out.length * 1.5));
                    bigger.set(out); out = bigger;
                }
                out.set(r.value, off); off += r.value.length;
                return readNext();
            });
        })();
        writer.write(payload).then(function () { return writer.close(); }, function () {});
        return readLoop.then(function () {
            if (!done) throw new Error('解压流未正常结束');
            return out.subarray(0, off);
        });
    }
    // 小于 16 MiB 等分 2 段；16 MiB 及以上等分 4 段。
    function planDownloadRanges(totalBytes) {
        var MiB = 1048576;
        var equalParts = totalBytes >= 16 * MiB ? 4 : 2;
        var ranges = [];
        var baseSize = Math.floor(totalBytes / equalParts);
        var extraBytes = totalBytes % equalParts;
        var offset = 0;
        for (var i = 0; i < equalParts; i++) {
            var size = baseSize + (i < extraBytes ? 1 : 0);
            ranges.push({ start: offset, end: offset + size - 1 });
            offset += size;
        }
        return ranges;
    }

    // 提取 dcz 内 <uuid>.pdf 条目（解压后仍为密文）
    function extractPdfEntry(dczUrl, uuid, onphase, tag) {
        // ① 尾块 64KB：取 EOCD（EOCD 固定在文件末尾，ZIP 规范）
        return gmRange(dczUrl, -65536, -1, null, tag).then(function (tail) {
            var eocd = findEOCD(tail);
            var eocdIdx = -1;
            for (var i = tail.length - 22; i >= 0; i--) {
                if (tail[i] === 0x50 && tail[i+1] === 0x4b && tail[i+2] === 0x05 && tail[i+3] === 0x06) { eocdIdx = i; break; }
            }
            if (eocdIdx < 0) throw new Error('未找到 EOCD');
            onphase && onphase('解析');
            // ② 中央目录：尾块装得下就地取；装不下（附件多的书可超 64KB）
            //    时按 cdSize 补一次精确 Range 请求
        var cdPromise;
            if (eocdIdx - eocd.cdSize >= 0) {
                cdPromise = Promise.resolve(tail.subarray(eocdIdx - eocd.cdSize, eocdIdx));
            } else {
                log('中央目录超出尾块范围，按精确范围补取（' + eocd.cdSize + ' 字节）');
                cdPromise = gmRange(dczUrl, eocd.cdOffset, eocd.cdOffset + eocd.cdSize - 1, null, tag);
            }
            return cdPromise.then(function (cdU8) {
                var entries = parseCentralDir(cdU8, 0, eocd.count);
                var entry = entries[uuid + '.pdf'];
                if (!entry) throw new Error('dcz 内未找到条目 ' + uuid + '.pdf（现有：' + Object.keys(entries).join(', ').slice(0, 120) + '）');
                // ③ 读本地文件头确定数据真实起点（本地 extra 长度可能与中央目录不同）
                return gmRange(dczUrl, entry.localOffset, entry.localOffset + 29 + 200, null, tag).then(function (lh) {
                    if (rdU32(lh, 0) !== 0x04034b50) throw new Error('本地文件头损坏');
                    var nameLen = rdU16(lh, 26), extraLen = rdU16(lh, 28);
                    var dataStart = entry.localOffset + 30 + nameLen + extraLen;
                    onphase && onphase('下载');
                    // 门限到时主动显示一次初始进度（0%+文件大小）。若只"延迟显示"，
                    // 无 onprogress 的管理器在门限到期时没有回调接管，"下载"会一直
                    // 挂到第一段完成。doneBytes>0（已有段内进度）则跳过，避免与
                    // 排队的延迟回调交错时百分比回退闪变。
                    var phaseGate = Date.now() + 200;
                    setTimeout(function () {
                        if (doneBytes === 0) reportProgress(0);
                    }, 200);
                    var totalMB = entry.compSize / 1048576;
                    // ④ 按文件大小分段；单本最多 4 段并发，全局受 acquireSegSlot
                    //    限制（SEG_CONC_TOTAL）。各段写入预分配缓冲区的固定偏移，
                    //    完成顺序无关；进度 = 已完成段字节 + 在途段 onprogress 字节
                    //    （管理器提供 loaded 时字节级，否则按段跳变）。
                    var ranges = planDownloadRanges(entry.compSize);
                    var CONC = Math.min(4, ranges.length);
                    var MAX_TRY = 3;          // 每段最多尝试 3 次（失败自动重试）
                    var out = new Uint8Array(entry.compSize);
                    var doneBytes = 0;
                    var segCount = ranges.length;
                    var segDone = new Array(segCount);   // 每段已完成字节（在途段由 onprogress 更新）
                    for (var zi = 0; zi < segCount; zi++) segDone[zi] = 0;
                    function completedBytes() {
                        var s = 0;
                        for (var k = 0; k < segCount; k++) s += segDone[k];
                        return s;
                    }
                    function reportProgress(completed) {
                        var wait = phaseGate - Date.now();
                        if (wait > 0) {
                            setTimeout(function () { reportProgress(completed); }, wait);
                            return;
                        }
                        var pct = Math.min(100, Math.round(completed / entry.compSize * 100));
                        var mb = (entry.compSize / 1048576).toFixed(0);
                        onphase && onphase(pct + '%\n共' + mb + ' MB');
                    }
                    function fetchSeg(i) {
                        var range = ranges[i];
                        var segStart = dataStart + range.start;
                        var segEnd = dataStart + range.end;
                        var expect = segEnd - segStart + 1;
                        return gmRange(dczUrl, segStart, segEnd, function (p) {
                            // 段内实时进度：onprogress 带 loaded 时字节级更新，
                            // 否则跳过（由段完成回调按段更新）
                            var loaded = p && ((typeof p.loaded === 'number') ? p.loaded : null);
                            if (loaded !== null) {
                                segDone[i] = Math.min(loaded, expect);
                                reportProgress(completedBytes());
                            }
                        }, tag).then(function (seg) {
                            if (isCancelled(uuid)) throw cancelledErr();
                            if (seg.length !== expect) throw new Error('第 ' + (i + 1) + ' 段数据不完整：期望 ' + expect + ' 实际 ' + seg.length);
                            out.set(seg, range.start);
                            segDone[i] = expect;
                            doneBytes = completedBytes();
                            reportProgress(doneBytes);
                        });
                    }
                    // 单段下载，失败自动重试（取消不重试）
                    // 全局并发闸门：多本书同时下载时，所有在途段请求合计不超过 SEG_CONC_TOTAL
                    function fetchSegWithRetry(i) {
                        var attempt = 0;
                        function go() {
                            attempt++;
                            segDone[i] = 0;   // 重新下载该段：进度归零，避免把重试流量计入
                            return acquireSegSlot(uuid).then(function (release) {
                                return fetchSeg(i).then(function (r) {
                                    release(); return r;
                                }, function (e) {
                                    release(); throw e;
                                });
                            }).catch(function (e) {
                                if (e && e.__cancelled) throw e;
                                if (isCancelled(uuid)) throw cancelledErr();
                                if (attempt >= MAX_TRY) {
                                    throw new Error('第 ' + (i + 1) + ' 段重试 ' + attempt + ' 次仍失败：' +
                                        (e && e.message ? e.message : e));
                                }
                                log('第 ' + (i + 1) + ' 段失败，稍后重试（第 ' + attempt + ' 次失败）');
                                reportProgress(completedBytes());
                                return new Promise(function (r) { setTimeout(r, 500 * attempt); }).then(go);
                            });
                        }
                        return go();
                    }
                    // 并发池：保持最多 CONC 个在途请求；任一段重试耗尽 → 拒绝（其余在途请求
                    // 结束后自行丢弃，其 rejection 已被下面收掉，不产生未处理拒绝）
                    var chain = new Promise(function (resolve, reject) {
                        var nextIdx = 0, active = 0, doneCount = 0, failed = false;
                        function launch() {
                            while (!failed && active < CONC && nextIdx < segCount) {
                                (function (i) {
                                    active++;
                                    fetchSegWithRetry(i).then(function () {
                                        active--; doneCount++;
                                        if (failed) return;
                                        if (doneCount === segCount) resolve();
                                        else launch();
                                    }, function (e) {
                                        active--;
                                        if (failed) return;
                                        failed = true;
                                        reject(e);
                                    });
                                })(nextIdx++);
                            }
                        }
                        launch();
                    });
                    return chain.then(function () {
                        if (isCancelled(uuid)) throw cancelledErr();
                        onphase && onphase('解压');
                        return inflateAll(out, entry.compSize * 6);
                    }).then(function (encU8) {
                        if (isCancelled(uuid)) throw cancelledErr();
                        return encU8;
                    });
                });
            });
        });
    }

    // ===== 解密：剥 0x400 框架 + AES-256-CBC（WebCrypto 自动去 PKCS7）=====
    function decryptPdfEntry(encU8, keyStr, uuid) {
        var body = encU8.subarray(0x400, encU8.length - 0x400);
        var keyBytes = new TextEncoder().encode(keyStr);
        var iv = new TextEncoder().encode(IV_STR);
        var imported = null;
        return crypto.subtle.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, ['decrypt'])
            .then(function (k) {
                imported = k;
                return crypto.subtle.decrypt({ name: 'AES-CBC', iv: iv }, k, body);
            })
            .then(function (pt) {
                var u8 = new Uint8Array(pt);
                if (!(u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46)) {
                    throw new Error('解密失败（%PDF 魔数不符）：密钥与书不匹配或格式异常');
                }
                return u8;
            });
    }

    // ===== 保存 =====
    function sanitize(name) { return String(name).replace(/[\\/:*?"<>|]/g, '／'); }
    function savePdf(u8, name) {
        // 保存动作必须在主世界执行：沙箱内的 a.click()/blob URL 不触发浏览器保存。
        // postMessage 的 data 会结构化克隆到主世界；CustomEvent.detail 跨世界不可读。
        var clean = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
        window.postMessage({ __shSavePdf: { name: name, buf: clean } }, location.origin);
        log('已请求保存：' + name + '（' + (u8.length / 1048576).toFixed(1) + 'MB）');
    }

    // ===== 书单缓存后台校验 =====
    // 缓存有效时页面已用缓存渲染；后台异步拉新书单对比：
    //   有差异 → 删除缓存 + 刷新页面（正在下载的书随刷新清空，用户已确认接受）
    //   一致   → 刷新缓存时间戳保鲜（内容验证过仍有效，避免满 7 天强制慢加载）
    //   无缓存/已过期 → 页面正走真实请求（拦截器放行并写缓存），不对比
    function bookcaseSignature(list) {
        // 语义对比：uuid+update_time+file_md5 排序后拼接（书单顺序变化不算差异）
        return list.map(function (b) {
            return b.uuid + '|' + b.update_time + '|' + b.file_md5;
        }).sort().join(';');
    }
    function backgroundCompare() {
        var cached = null;
        try {
            var c = JSON.parse(localStorage.getItem(BC_CACHE_KEY) || 'null');
            if (c && Date.now() - c.t < BC_CACHE_TTL) cached = c;
        } catch (e) {}
        if (!cached) return;
        // 缓存刚写入（本次加载刚拉过真实数据）→ 无需再对比，避免白拉 1.4MB
        if (Date.now() - cached.t < 60 * 1000) return;
        setTimeout(function () {
            apiGet('/teaching/api/v1/usebook/web/bookcase').then(function (j) {
                var fresh = dedupBookcase(j.data || []);
                var old = dedupBookcase((JSON.parse(cached.body)).data || []);
                if (bookcaseSignature(fresh) !== bookcaseSignature(old)) {
                    log('书单已更新（与新数据存在差异），删除缓存并刷新页面');
                    localStorage.removeItem(BC_CACHE_KEY);
                    location.reload();
                } else {
                    // 保鲜：写回查重后的体（cached.body 可能来自旧版本的未查重缓存，
                    // 原样写回会让查重结果丢失）
                    try {
                        var j2 = JSON.parse(cached.body);
                        j2.data = old;
                        localStorage.setItem(BC_CACHE_KEY, JSON.stringify({ t: Date.now(), body: JSON.stringify(j2) }));
                    } catch (e) {}
                }
            }).catch(function (e) {
                logErr('书单后台对比失败（不影响页面使用）', e);
            });
        }, 3000);   // 延迟 3 秒，避开页面初始化请求高峰
    }
    function downloadBook(uuid, ui) {
        delete dlCancelFlags[uuid];   // 清上次取消残留
        dlCancelReadyAt[uuid] = Date.now() + CANCEL_DELAY;   // 0.2s 后才允许取消（防误触）
        ui.start();
        return findBook(uuid).then(function (book) {
            if (isCancelled(uuid)) throw cancelledErr();
            ui.set('…');
            // 命名规则：<书本的平台显示名称>_<ISBN>_v<YYYY-MM-DD>（update_time 的日期部分，
            // 如 v2026-08-23；同一 isbn 同日多版本以该日期区分，v 前缀表示版本号）
            var upd = (book.update_time || '').slice(0, 10);   // 'YYYY-MM-DD HH:MM:SS' → 日期
            var name = sanitize((book.title || book.short_title || book.isbn || uuid) +
                '_' + (book.isbn || '无ISBN') + '_v' + upd) + '.pdf';
            var keyPath = '/teaching/api/v1/textbook/key/' + uuid;
            return apiGet(keyPath, null, uuid).then(function (j) {
                if (isCancelled(uuid)) throw cancelledErr();
                var key = j.data;
                if (!key || String(key).length !== 32) throw new Error('密钥接口返回异常：' + JSON.stringify(j).slice(0, 80));
                log('密钥已获取（' + uuid.slice(0, 8) + '）');
                return extractPdfEntry(book.file_path, uuid, function (phase) { ui.set(phase); }, uuid)
                    .then(function (encU8) {
                        if (isCancelled(uuid)) throw cancelledErr();
                        ui.set('解密');
                        return decryptPdfEntry(encU8, key, uuid).then(function (pdf) {
                            if (isCancelled(uuid)) throw cancelledErr();
                            savePdf(pdf, name);
                            ui.done();
                        });
                    });
            }, function (e) { throw e; });
        }).catch(function (e) {
            if (e && e.__cancelled) {
                dlCancelFlags[uuid] = false;
                log('下载已取消：' + uuid.slice(0, 8));
                ui.cancelled();
                return;
            }
            logErr('下载失败：' + uuid, e);
            ui.fail('失败：' + (e && e.message ? e.message : e));
        });
    }

    // ===== 页面分支（两个页面共用的按钮工厂）=====
    function makeState() { return { busy: false }; }

    // ---------- 书架列表页：封面右下角 ----------
    // 状态注册表（uuid 键控）：Vue 重渲染会重建书卡与按钮，进行中的下载显示
    // 统一走状态表，重建按钮时从表恢复
    var shStates = {};
    function shState(uuid) { if (!shStates[uuid]) shStates[uuid] = { busy: false }; return shStates[uuid]; }
    // ===== 封面底部“上架于 YYYY/MM/DD”横条 =====
    // 数据源：优先书单缓存（同键，主世界写、沙箱读，零请求）；
    // 缓存缺该书时回退 GM 拉书单再取。日期取 update_time 的完整日期。
    var ymMap = null;
    function yearMonthOf(uuid) {
        if (!ymMap) {
            ymMap = {};
            try {
                var c = JSON.parse(localStorage.getItem('sh_bookcase_cache_v1') || 'null');
                if (c && typeof c.body === 'string') {
                    var j = JSON.parse(c.body);
                    (j.data || []).forEach(function (b) {
                        if (b && b.uuid && b.update_time) ymMap[b.uuid] = String(b.update_time).slice(0, 7);
                    });
                }
            } catch (e) {}
        }
        return ymMap[uuid] || '';
    }
    // 完整日期（YYYY/MM/DD）——横条文案用
    function bookDate(uuid) {
        var c = null;
        try {
            var raw = JSON.parse(localStorage.getItem('sh_bookcase_cache_v1') || 'null');
            if (raw && typeof raw.body === 'string') c = JSON.parse(raw.body);
        } catch (e) {}
        var list = (c && c.data) || [];
        for (var i = 0; i < list.length; i++) {
            if (list[i] && list[i].uuid === uuid && list[i].update_time) {
                return String(list[i].update_time).slice(0, 10).replace(/-/g, '/');
            }
        }
        return '';
    }
    // 缓存缺该书时，用 GM 拉一次全量书单补齐映射，并回填所有已插入的横条
    function ensureYmMap() {
        if (ymMap && ymMap.__filled) return;
        apiGet('/teaching/api/v1/usebook/web/bookcase').then(function (j) {
            var m = {};
            (j.data || []).forEach(function (b) {
                if (b && b.uuid && b.update_time) m[b.uuid] = String(b.update_time).slice(0, 7);
            });
            if (Object.keys(m).length) {
                ymMap = m;   // 整体替换为实时数据（覆盖缓存口径）
                m.__filled = true;
            } else if (!ymMap) {
                ymMap = {}; ymMap.__filled = true;
            } else {
                ymMap.__filled = true;
            }
            tick();   // 触发一轮扫描回填文字
        }).catch(function (e) {
            logErr('书单拉取失败（更新日期横条可能为空）', e);
            if (!ymMap) { ymMap = {}; }
            ymMap.__filled = true;
        });
    }

    var listCssDone = false;
    function enhanceList() {
        if (!listCssDone) {
            var css = document.createElement('style');
            css.textContent =
                '.ndr-sh-btn{position:absolute;bottom:calc(6px*var(--ndr-s,1));right:calc(6px*var(--ndr-s,1));' +
                'width:calc(64px*var(--ndr-s,1));height:calc(64px*var(--ndr-s,1));' +
                'border-radius:calc(32px*var(--ndr-s,1));display:inline-flex;align-items:center;justify-content:center;' +
                'cursor:pointer;background:rgba(0,0,0,.25);border:none;padding:0;color:rgba(255,255,255,.8);' +
                'font-size:calc(16px*var(--ndr-s,1));line-height:1;' +
                'z-index:5;-webkit-appearance:none;appearance:none;transition:background .15s,color .15s}' +
                '.ndr-sh-btn.ndr-busy{color:rgba(255,255,255,.9)!important}' +
                '.ndr-sh-btn:hover,.ndr-sh-btn:active,.ndr-sh-btn.ndr-busy{background:rgba(0,0,0,.5)!important}' +
                '.ndr-sh-btn svg{width:59.375%;height:59.375%;fill:currentColor}' +   // 38/64：随按钮等比
                // 阅读器按钮的 MD3 指示器（复用 sh-spin/sh-sweep 动画与 64 viewBox 几何，
                // 显示尺寸按阅读器按钮 2.7rem 高度适配为 36px）
                '.sh-rd-ring{position:absolute;left:50%;top:50%;width:36px;height:36px;' +
                'margin:-18px 0 0 -18px;pointer-events:none}' +
                '.sh-rd-ring svg{width:100%;height:100%;display:block;' +
                'animation:sh-spin 1.334s linear infinite;transform-origin:50% 50%}' +
                '.sh-rd-ring .trk{stroke:rgba(255,255,255,.18)}' +
                '.sh-rd-ring .act{stroke:#fff;animation:sh-sweep 5.332s ease-in-out infinite}' +
                '.sh-rd-ring.det svg{animation:none;transform:rotate(-90deg)}' +
                '.sh-rd-ring.det .act{animation:none;transition:stroke-dashoffset .2s linear}' +
                '.sh-rd-ring .sh-mid{position:absolute;inset:0;display:flex;flex-direction:column;' +
                'align-items:center;justify-content:center;text-align:center}' +
                '.sh-rd-ring .sh-mid .pct{font-size:13px;line-height:1.25}' +
                '.sh-rd-ring .sh-mid .mb{font-size:8px;line-height:1.3;opacity:.8}' +
                // MD3 风格加载指示器（纯 CSS 动画，与 JS 主线程解耦——解压/解密时依然流畅）：
                // ① 不确定态：270° 弧旋转 + 弧长伸缩（规范周期 1334/5332ms）
                //    dasharray 用绝对数值（SVG 内百分比不可靠）；viewBox r=30 对应周长 188.5
                '@keyframes sh-spin{to{transform:rotate(360deg)}}' +
                '@keyframes sh-sweep{0%{stroke-dasharray:2 186.5}50%{stroke-dasharray:141.4 47.1}' +
                '100%{stroke-dasharray:2 186.5}}' +
                '.ndr-sh-btn .sh-ring{position:absolute;inset:0;margin:auto;width:100%;height:100%;' +
                'animation:sh-spin 1.334s linear infinite;transform-origin:50% 50%}' +
                '.ndr-sh-btn .sh-ring .trk{stroke:rgba(255,255,255,.18)}' +
                '.ndr-sh-btn .sh-ring .act{stroke:#fff;animation:sh-sweep 5.332s ease-in-out infinite}' +
                // ② 确定态：环形进度（act 的 dashoffset 由 JS 按百分比设定），从顶部起
                '.ndr-sh-btn .sh-ring.det{animation:none;transform:rotate(-90deg)}' +
                '.ndr-sh-btn .sh-ring.det .act{animation:none;transition:stroke-dashoffset .2s linear}' +
                '.ndr-sh-btn .sh-mid{position:absolute;inset:0;display:flex;flex-direction:column;' +
                'align-items:center;justify-content:center;text-align:center;' +
                'font-size:max(calc(16px*var(--ndr-s,1)),10px)}' +
                '.ndr-sh-btn .sh-mid .pct{font-size:max(calc(15px*var(--ndr-s,1)),10px);line-height:1.25}' +
                '.ndr-sh-btn .sh-mid .mb{font-size:max(calc(9px*var(--ndr-s,1)),7px);line-height:1.3;opacity:.8}' +
                // 更新日期横条：纯色 rgba(0,0,0,.4)，文字正体、透明度 80%
                '.ndr-ym{position:absolute;left:0;right:0;bottom:0;height:calc(16px*var(--ndr-s,1));' +
                'background:rgba(0,0,0,.4);z-index:4;pointer-events:none;font-style:normal;' +
                'padding:0 calc(6px*var(--ndr-s,1));box-sizing:border-box;text-align:center;' +
                'line-height:calc(16px*var(--ndr-s,1));' +
                // 站点全局 text-indent:14px 会被继承，使行盒右移 7px(=14/2)，
                // 任一种居中方式都会偏——必须在此重置
                'text-indent:0}' +
                '.ndr-ym > div{display:inline;text-indent:0;font-size:calc(11px*var(--ndr-s,1));' +
                'color:#fff;opacity:.8;white-space:nowrap;font-style:normal;' +
                'text-autospace:normal}' +
                // 站点右上角学年角标默认不透明会遮住封面，改为 75% 不透明
                '.book_list_li span div[data-v-fa2ce5a6]{opacity:.75}' +
                // 有横条时下载按钮上移：横条高(16px)+间距(6px)=22px，随封面等比
                '.ndr-sh-btn.ndr-ym-on{bottom:calc(22px*var(--ndr-s,1))}';
            document.head.appendChild(css);
            listCssDone = true;
        }
        var lis = document.querySelectorAll('.book_list_li');
        var added = 0;
        for (var i = 0; i < lis.length; i++) {
            var li = lis[i];
            var img = li.querySelector('img.book_img');
            if (!img) continue;
            // 懒加载：视口外的书 src 是占位图，真实地址在 data-src —— 必须优先读 data-src
            var m = (img.getAttribute('data-src') || img.getAttribute('src') || '').match(/cover\/([0-9a-f]{32})\//);
            if (!m) continue;
            var uuid = m[1];
            // uuid 以封面 URL 解析为准。站点筛选切换时 Vue 就地复用 li（只更新
            // img.src，不清除注入的 data-sh 标记与按钮），旧标记会导致点击下载到
            // "全部"态同位置的旧书。故每次扫描都校验标记与当前书一致，
            // 不一致则更新标记并重建按钮。
            var marked = li.getAttribute('data-sh');
            var oldBtn = li.querySelector('.ndr-sh-btn');
            if (marked === uuid && oldBtn) continue;   // 标记一致且按钮在 → 正常
            li.setAttribute('data-sh', uuid);
            if (oldBtn) oldBtn.remove();               // 移除绑定错书的旧按钮（其状态在 shStates[旧uuid]）
            // 按钮锚定封面图本身：把 img 包进定位容器（li>span 高度含书名，
            // 挂 span/li 上会落到文字区）
            var imgWrap;
            if (img.parentElement && img.parentElement.classList.contains('ndr-img-wrap')) {
                imgWrap = img.parentElement;           // 已包装（Vue 复用 img 节点）：复用容器
            } else {
                imgWrap = document.createElement('span');
                imgWrap.className = 'ndr-img-wrap';
                imgWrap.style.cssText = 'position:relative;display:inline-block;';
                img.parentNode.insertBefore(imgWrap, img);
                imgWrap.appendChild(img);
                // img 改块级：消除 inline-block 容器内行内图片的基线空隙（约 5px），
                // 否则按钮 bottom 与 right 的空隙不对称
                img.style.display = 'block';
            }
            // 相对尺寸基准：--ndr-s = 封面实际宽度 / 166.25（基准宽度）。
            // 所有按钮/横条尺寸用 calc(Npx * var(--ndr-s))，封面缩放时等比跟随，
            // 避免 rem/px 在封面变小时相对过大（遮挡过多）或变小时过小。
            var cw = img.offsetWidth || img.clientWidth || 0;
            if (cw > 50) imgWrap.style.setProperty('--ndr-s', (cw / 166.25).toFixed(4));
            var btn = document.createElement('button');
            btn.className = 'ndr-sh-btn';
            btn.title = '下载教材';
            btn.classList.add('ndr-ym-on');   // 横条存在时按钮上移避让（CSS 控制 bottom）
            btn.innerHTML = '<svg viewBox="0 -960 960 960" style="width:59.375%;height:59.375%;fill:currentColor;"><path d="M480-320 280-520l56-58 104 104v-326h80v326l104-104 56 58-200 200ZM240-160q-33 0-56.5-23.5T160-240v-120h80v120h480v-120h80v120q0 33-23.5 56.5T720-160H240Z"/></svg>';
            (function (u, b) {
                var st = shState(u);
                // 无条件指向本按钮：工厂创建的按钮是该 uuid 当前的按钮（此刻尚未
                // 插入 DOM，isConnected=false——若加守卫会挡住状态恢复，
                // 下载中的书筛选切回后会显示"未开始"图标）。
                st.el = b;
                // MD3 指示器：busy 时叠加环形（determinate/indeterminate 自适应），
                // 非 busy 状态由 innerHTML 重置自然清除。动画纯 CSS，与 JS 主线程解耦。
                function ensureRing(det, pct) {
                    var ring = b.querySelector('.sh-ring');
                    var want = 'sh-ring' + (det ? ' det' : '');
                    if (ring && ring.getAttribute('class') !== want) { ring.remove(); ring = null; }
                    if (!ring) {
                        var NS = 'http://www.w3.org/2000/svg';
                        ring = document.createElementNS(NS, 'svg');
                        ring.setAttribute('class', want);
                        ring.setAttribute('viewBox', '0 0 64 64');
                        ring.innerHTML =
                            '<circle class="trk" cx="32" cy="32" r="30" fill="none" stroke-width="4"/>' +
                            '<circle class="act" cx="32" cy="32" r="30" fill="none" stroke-width="4"/>';
                        b.insertBefore(ring, b.firstChild);
                        var mid = document.createElement('div');
                        mid.className = 'sh-mid';
                        b.appendChild(mid);
                    }
                    var mid = b.querySelector('.sh-mid');
                    if (!mid) {
                        mid = document.createElement('div');
                        mid.className = 'sh-mid';
                        b.appendChild(mid);
                    }
                    if (det) {
                        var act = ring.querySelector('.act');
                        act.style.strokeDasharray = '188.5';
                        act.style.strokeDashoffset = String(188.5 * (1 - (pct || 0) / 100));
                    }
                    return mid;
                }
                function paint() {
                    var el = st.el;
                    if (!el) return;
                    // 无 isConnected 守卫：断连节点更新无害（筛选切走时保留状态表），
                    // 而工厂初始化时按钮尚未连接——加守卫会挡住状态恢复
                    if (st.phase === 'done') { el.textContent = '✓'; el.classList.add('ndr-busy'); return; }
                    if (st.phase === 'failed') { el.textContent = '×'; el.classList.add('ndr-busy'); return; }
                    if (st.phase === 'cancelled') { el.textContent = '已取消'; el.classList.remove('ndr-busy'); return; }
                    if (st.busy) {
                        el.classList.add('ndr-busy');
                        var t = String(st.text || '…');
                        var det = null, pct = null, twoLine = null;
                        if (t.indexOf('\n') > -1) {
                            var pp = t.split('\n');
                            det = true; pct = parseInt(pp[0], 10) || 0; twoLine = pp;
                        } else if (/%$/.test(t)) {
                            det = true; pct = parseInt(t, 10) || 0;
                        }
                        // 首次进入 busy：清空按钮内容（MD3：图标被指示器替代）。
                        // 此后文字更新只改中心文字——若每次重建指示器，CSS 动画会
                        // 从 0° 重启，视觉上抽搐。
                        if (!el.querySelector('.sh-ring')) el.innerHTML = '';
                        ensureRing(det, pct);
                        var midEl = el.querySelector('.sh-mid');
                        if (twoLine) {
                            midEl.innerHTML = '<span class="pct">' + twoLine[0] + '</span>' +
                                '<span class="mb">' + twoLine[1] + '</span>';
                        } else {
                            midEl.textContent = t;
                        }
                        return;
                    }
                    el.classList.remove('ndr-busy');
                    el.innerHTML = '<svg viewBox="0 -960 960 960" style="width:59.375%;height:59.375%;fill:currentColor;"><path d="M480-320 280-520l56-58 104 104v-326h80v326l104-104 56 58-200 200ZM240-160q-33 0-56.5-23.5T160-240v-120h80v120h480v-120h80v120q0 33-23.5 56.5T720-160H240Z"/></svg>';
                }
                paint();
                b.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    ev.preventDefault();
                    if (st.busy) {
                        // 下载中再点 = 取消；但开始后 CANCEL_DELAY 内忽略点击（防误触）
                        if (!cancelReady(u)) return;
                        cancelDownload(u); return;
                    }
                    st.busy = true;
                    st.phase = 'run';
                    st.el = b;
                    paint();
                    downloadBook(u, {
                        start: function () { paint(); },
                        set: function (t) { st.text = t; paint(); },
                        cancelled: function () {
                            st.busy = false; st.phase = 'cancelled';
                            if (b.isConnected) st.el = b;
                            paint();
                            setTimeout(function () {
                                st.phase = '';
                                if (st.el && st.el.isConnected) paint();
                            }, 1500);
                        },
                        done: function () {
                            st.phase = 'done';
                            if (b.isConnected) st.el = b;
                            paint();
                            setTimeout(function () {
                                st.phase = ''; st.busy = false;
                                if (st.el && st.el.isConnected) paint();
                            }, 3500);
                        },
                        fail: function (msg) {
                            st.phase = 'failed'; st.msg = msg;
                            if (b.isConnected) st.el = b;
                            paint();
                            if (b.isConnected) b.title = msg;
                            setTimeout(function () {
                                st.phase = ''; st.busy = false;
                                if (st.el && st.el.isConnected) { paint(); st.el.title = '下载教材'; }
                            }, 4000);
                        }
                    });
                });
            })(uuid, btn);
            imgWrap.appendChild(btn);
            // 渐变横条注入封面容器（imgWrap 必须已含 img，否则 bottom:0 会落在错误位置）
            var bar = li.querySelector('.ndr-ym');
            if (!bar) {
                bar = document.createElement('div');
                bar.className = 'ndr-ym';
                bar.setAttribute('data-sh-ym-book', uuid);
                bar.appendChild(document.createElement('div'));
                imgWrap.appendChild(bar);
            }
            if (bar.getAttribute('data-sh-ym-book') !== uuid) {
                bar.setAttribute('data-sh-ym-book', uuid);
                bar.firstChild.textContent = '';
            }
            var ym = yearMonthOf(uuid);
            if (ym && bar.firstChild.textContent.indexOf(ym) < 0) {
                bar.firstChild.textContent = '上架于' + (bookDate(uuid) || String(ym).replace(/-/g, '/'));
            }
            added++;
        }
        if (added) log('书架新注入 ' + added + ' 个下载按钮');
    }

    // ---------- 阅读器页：右侧工具栏插入 iView 同款按钮 ----------
    // 阅读器路由：/reading（可带查询参数）。用 pathname 精确匹配，不掺 search。
    function isReaderPage() { return /^\/reading(\/|$)/.test(location.pathname); }
    function getSystemBookId() {
        var m = location.search.match(/[?&]systemBookId=([0-9a-f]{32})/);
        return m ? m[1] : null;
    }
    // ===== 阅读器按钮：主世界渲染 + DOM 事件回传 =====
    // 沙箱与页面主世界隔离，element.__vue__ 不可访问，沙箱内无法 patch Vue 组件。方案：
    //   ① patch 代码经 <script> 逃逸到主世界执行（__vue__ 可用，走真渲染管线）；
    //   ② 按钮点击派发 DOM 自定义事件（DOM 跨世界共享），沙箱监听后执行下载链路；
    //   ③ 主世界的日志直接 console.log（主世界 console 即调试面板那一侧）。
    function shMainWorldCode() {
        // 此函数源码会在页面主世界执行（经 <script> 注入）。
        // 注意：这里不能引用沙箱闭包的任何变量（隔离世界）。
        if (window.__shMainInstalled) return;
        window.__shMainInstalled = true;
        var PREFIX = 'SH_MAIN';
        function findTurn() {
            var host = document.querySelector('.image2');
            if (!host) return null;
            var p = host;
            while (p) {
                if (p.__vue__ && p.__vue__.$options && p.__vue__.$options.name === 'turn') return p.__vue__;
                p = p.parentElement;
            }
            return null;
        }
        function findVnodeByClass(node, cls) {
            if (!node) return null;
            if (node.data && node.data.staticClass === cls) return node;
            var ch = node.children;
            if (ch) for (var i = 0; i < ch.length; i++) { var r = findVnodeByClass(ch[i], cls); if (r) return r; }
            return null;
        }
        function tryPatch() {
            var vm = findTurn();
            if (!vm) return false;
            if (vm.__shPatched) return true;
            var host = document.querySelector('.image1');
            var tipEl = host.querySelector('.ivu-tooltip');
            var btnEl = host.querySelector('.ivu-btn');
            var TC = tipEl && tipEl.__vue__ && tipEl.__vue__.constructor;
            var BC = btnEl && btnEl.__vue__ && btnEl.__vue__.constructor;
            if (!TC || !BC) return false;
            var m = location.search.match(/[?&]systemBookId=([0-9a-f]{32})/);
            if (m) document.documentElement.setAttribute('data-sh-uuid', m[1]);
            var orig = vm.$options.render;
            vm.$options.render = function () {
                var vnode = orig.apply(this, arguments);
                try {
                    var image1 = findVnodeByClass(vnode, 'image1');
                    if (!image1 || !image1.children) return vnode;
                    var group = null;
                    for (var i = 0; i < image1.children.length; i++) {
                        var c = image1.children[i];
                        if (c && c.componentOptions && c.componentOptions.tag === 'ButtonGroup') { group = c; break; }
                    }
                    if (!group) return vnode;
                    // ButtonGroup 是组件，Vue 渲染用的是 componentOptions.children
                    // （默认插槽，含全部原生按钮），而非 vnode.children——改后者无效。
                    var co = group.componentOptions;
                    if (!co || !co.children) return vnode;
                    var h = this.$createElement;
                    // 同步 .image1 组样式：组内目录/标签按钮为 primary 蓝底。
                    // busy 状态（沙箱经 data-sh-busy 属性通知）：render 条件渲染 icon——
                    // busy 时 vnode 树里不存在 icon 节点，重渲染不会恢复它
                    // （此前 style.display 隐藏会被重渲染重置 → 图标与文字重合）。
                    var busyNow = document.documentElement.getAttribute('data-sh-busy') === '1';
                    var icon = busyNow ? null : h('i', { domProps: { innerHTML:
                        '<svg viewBox="0 -960 960 960" style="width:25px;height:25px;fill:currentColor;' +
                        'vertical-align:middle;display:inline-block;">' +
                        '<path d="M480-320 280-520l56-58 104 104v-326h80v326l104-104 56 58-200 200' +
                        'ZM240-160q-33 0-56.5-23.5T160-240v-120h80v120h480v-120h80v120q0 33-23.5 56.5T720-160H240Z"/></svg>' } });
                    var btn = h(BC, {
                        props: { type: 'primary' },
                        style: { height: '2.7rem', marginBottom: '0.5rem' },
                        nativeOn: { click: function () {
                            document.dispatchEvent(new CustomEvent('sh-dl-click'));
                        } }
                    }, icon ? [icon] : []);
                    var tip = h(TC, {
                        props: { content: '下载教材', placement: 'right-start' },
                        // attrs 会合并到组件根元素——interval 用该 id 检测按钮是否还在 DOM
                        attrs: { id: 'sh-download-wrap' }
                    }, [btn]);
                    // co.children 每次 render 都是新数组，concat 不会累积
                    co.children = co.children.concat([ tip, h('br') ]);
                } catch (e) { console.error('[上海教材] 主世界注入失败', e); }
                return vnode;
            };
            vm.__shPatched = true;
            vm.$forceUpdate();
            // busy 状态（沙箱经 data-sh-busy 属性通知）：render 条件渲染 icon——
            // busy 时 vnode 树里不存在 icon 节点，Vue 重渲染永远不会恢复它
            // （此前用 style.display 隐藏，会被重渲染重置 → 图标与文字重合）。
            // 属性变化经 MutationObserver 触发重渲染。
            try {
                var busyMO = new MutationObserver(function () {
                    try {
                        var v2 = findTurn();
                        if (v2 && v2.__shPatched) v2.$forceUpdate();
                    } catch (e2) {}
                });
                busyMO.observe(document.documentElement, { attributes: true, attributeFilter: ['data-sh-busy'] });
            } catch (e) {}
            console.log('[上海教材] 主世界 render 补丁完成（原生渲染管线），按钮已注入');
            return true;
        }
        tryPatch();
        // 主世界保存：postMessage 的 data 经结构化克隆到本世界（沙箱内 a.click() 无效）
        window.addEventListener('message', function (ev) {
            try {
                if (ev.origin !== location.origin) return;
                var d = ev.data && ev.data.__shSavePdf;
                if (!d) return;
                var file = new File([d.buf], d.name, { type: 'application/octet-stream' });
                var a = document.createElement('a');
                a.href = URL.createObjectURL(file);
                a.download = d.name;
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
                console.log('[上海教材] 主世界保存已触发：' + d.name);
            } catch (e) { console.error('[上海教材] 主世界保存失败', e); }
        });
        // SPA 路由切换可能重建组件：常驻检查。
        // 已 patch 但 DOM 里按钮被后续重渲染移除时（vnode → DOM 的间隙），
        // 需要 forceUpdate 重新走一次 render——render 内的插槽追加会让按钮重新出现。
        setInterval(function () {
            try {
                var vm = findTurn();
                if (!vm) return;
                if (!vm.__shPatched) { tryPatch(); return; }
                if (!document.getElementById('sh-download-wrap')) {
                    console.log('[上海教材] 检测到按钮不在 DOM，触发重渲染');
                    vm.$forceUpdate();
                }
            } catch (e) {}
        }, 1000);
    }

    // ===== 沙箱侧：安装主世界补丁 + 监听点击事件 =====
    var dlClickBound = false;
    function installReaderButton() {
        try {
            var sc = document.createElement('script');
            sc.textContent = '(' + shMainWorldCode.toString() + ')();';
            (document.head || document.documentElement).appendChild(sc);
            setTimeout(function () { sc.remove(); }, 0);
        } catch (e) { logErr('主世界补丁安装失败', e); }
        if (!dlClickBound) {
            dlClickBound = true;
            // 阅读器按钮的 MD3 指示器（与列表页同一套动画/几何，尺寸适配 2.7rem 按钮）
            function rdRingShow(btnEl, det, pct) {
                if (!btnEl) return null;
                btnEl.style.position = 'relative';
                var want = 'sh-rd-ring' + (det ? ' det' : '');
                // 模式不变则复用现有环——每次进度更新都重建会闪断（列表页同类问题已修）
                var wrap = btnEl.querySelector('.sh-rd-ring');
                if (wrap && wrap.className !== want) { wrap.remove(); wrap = null; }
                if (!wrap) {
                    var NS = 'http://www.w3.org/2000/svg';
                    wrap = document.createElement('div');
                    wrap.className = want;
                    var svg = document.createElementNS(NS, 'svg');
                    svg.setAttribute('viewBox', '0 0 64 64');
                    svg.innerHTML =
                        '<circle class="trk" cx="32" cy="32" r="30" fill="none" stroke-width="4"/>' +
                        '<circle class="act" cx="32" cy="32" r="30" fill="none" stroke-width="4"/>';
                    wrap.appendChild(svg);
                    var m0 = document.createElement('div');
                    m0.className = 'sh-mid';
                    wrap.appendChild(m0);
                    btnEl.appendChild(wrap);
                }
                var mid = wrap.querySelector('.sh-mid');
                if (det) {
                    var act = wrap.querySelector('.act');
                    act.style.strokeDasharray = '188.5';
                    act.style.strokeDashoffset = String(188.5 * (1 - (pct || 0) / 100));
                }
                return mid;
            }
            function rdRingSetText(mid, t) {
                if (!mid) return;
                if (t.indexOf('\n') > -1) {
                    var pp = t.split('\n');
                    mid.innerHTML = '<span class="pct">' + pp[0] + '</span><span class="mb">' + pp[1] + '</span>';
                } else {
                    mid.textContent = t;
                }
            }
            document.addEventListener('sh-dl-click', function () {
                var uuid = document.documentElement.getAttribute('data-sh-uuid') || getSystemBookId();
                if (!uuid) { logErr('收到点击但无 systemBookId'); return; }
                if (readerState.busy) {
                    // 下载中再点 = 取消；但开始后 CANCEL_DELAY 内忽略点击（防误触）
                    if (!cancelReady(uuid)) return;
                    cancelDownload(uuid); return;
                }
                readerState.busy = true;
                // busy 状态经 data-sh-busy 属性传给主世界：render 条件渲染 icon
                // （busy 时 vnode 树里没有 icon 节点，重渲染不会恢复——彻底解决重合）
                document.documentElement.setAttribute('data-sh-busy', '1');
                var btnEl = document.querySelector('#sh-download-wrap .ivu-btn');
                if (btnEl) btnEl.style.width = btnEl.offsetWidth + 'px'; // 锁定宽度：完成/失败态按钮不变窄（实测）
                var mid = rdRingShow(btnEl, false, 0);
                downloadBook(uuid, {
                    start: function () { rdRingSetText(mid, '…'); },
                    set: function (t) {
                        // 确定态切换：两行（pct + 共N MB）或百分比结尾的文案 → 确定态环形
                        var det = t.indexOf('\n') > -1 || /%$/.test(t);
                        if (det) {
                            var pct = parseInt(t, 10) || 0;
                            mid = rdRingShow(btnEl, true, pct);
                        }
                        rdRingSetText(mid, t);
                    },
                    done: function () {
                        var old = btnEl && btnEl.querySelector('.sh-rd-ring');
                        if (old) old.remove();
                        // 插入文字 span 而非 textContent 赋值——textContent 会摧毁按钮
                        // 子节点（icon 节点与 Vue vnode 失配），恢复时图标消失
                        var s = document.createElement('span');
                        s.className = 'sh-dl-state';
                        s.textContent = '✓';
                        if (btnEl) btnEl.appendChild(s);
                        setTimeout(function () {
                            s.remove();
                            document.documentElement.removeAttribute('data-sh-busy'); // 主世界重渲染恢复图标
                            if (btnEl) btnEl.style.width = '';
                            readerState.busy = false;
                        }, 3500);
                    },
                    fail: function (msg) {
                        var old = btnEl && btnEl.querySelector('.sh-rd-ring');
                        if (old) old.remove();
                        var s = document.createElement('span');
                        s.className = 'sh-dl-state';
                        s.textContent = '×';
                        if (btnEl) btnEl.appendChild(s);
                        if (btnEl) btnEl.title = msg;
                        logErr('下载失败：' + uuid, msg);
                        setTimeout(function () {
                            s.remove();
                            document.documentElement.removeAttribute('data-sh-busy');
                            if (btnEl) { btnEl.style.width = ''; btnEl.title = ''; }
                            readerState.busy = false;
                        }, 4000);
                    },
                    cancelled: function () {
                        var ring = btnEl && btnEl.querySelector('.sh-rd-ring');
                        if (ring) ring.remove();
                        var st = btnEl && btnEl.querySelector('.sh-dl-state');
                        if (st) st.remove();
                        document.documentElement.removeAttribute('data-sh-busy'); // 主世界重渲染恢复图标
                        if (btnEl) btnEl.style.width = '';
                        readerState.busy = false;
                        log('下载已取消：' + uuid.slice(0, 8));
                    }
                });
            });
            log('阅读器点击监听已绑定（DOM 事件跨世界回传）');
        }
    }
    var readerState = { busy: false };

    // ===== 分发 =====
    // 不按 URL 分派：两个增强函数各自有 DOM 自检，无条件都调用最稳
    // （曾用 URL 判断，真实阅读页路径与猜测不一致时阅读器分支永不执行）。
    function tick() {
        try {
            installReaderButton();
            enhanceList();
        } catch (e) { logErr('tick 异常', e); }
    }
    // 启动：document-start 时 body 尚不存在，等 DOMContentLoaded；懒加载换 src 也需触发补挂
    function startTicks() {
        tick();
        ensureYmMap();   // 拉实时书单补齐更新日期（缓存缺该书时兜底）
        backgroundCompare();   // 书单缓存后台校验（有差异→删缓存+刷新页面；一致→刷新时间戳保鲜）
        var timer = null;
        new MutationObserver(function () {
            if (timer) return;
            timer = setTimeout(function () { timer = null; tick(); }, 400);
        }).observe(document.body, {
            childList: true, subtree: true,
            attributes: true, attributeFilter: ['src', 'data-src'] // 懒加载换地址时触发补挂
        });
    }
    // 窗口尺寸变化（横竖屏切换/窗口缩放）：封面宽度变化 → 重算所有缩放系数。
    // resize 不触发 MutationObserver，需单独监听。
    var shResizeTimer = null;
    window.addEventListener('resize', function () {
        if (shResizeTimer) clearTimeout(shResizeTimer);
        shResizeTimer = setTimeout(function () {
            shResizeTimer = null;
            var wraps = document.querySelectorAll('.ndr-img-wrap');
            for (var i = 0; i < wraps.length; i++) {
                var im = wraps[i].querySelector('img.book_img');
                var w = im && (im.offsetWidth || im.clientWidth);
                if (w > 50) wraps[i].style.setProperty('--ndr-s', (w / 166.25).toFixed(4));
            }
            tick();
        }, 250);
    });

    if (document.body) startTicks();
    else document.addEventListener('DOMContentLoaded', startTicks);
})();
