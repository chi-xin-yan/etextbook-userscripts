// ==UserScript==
// @name         “国家中小学智慧教育平台”教材下载助手
// @namespace    国家中小学智慧教育平台教材下载
// @version      2.6.7
// @description  在教材列表页和教材详情页提供整本教材 PDF 下载，文件名自动使用教材标题。代理下载时显示实时进度与阶段并支持取消，也可切换为浏览器下载器模式。
// @author       池心砚
// @match        https://basic.smartedu.cn/*
// @connect      r1-ndr-private.ykt.cbern.com.cn
// @connect      r2-ndr-private.ykt.cbern.com.cn
// @connect      r3-ndr-private.ykt.cbern.com.cn
// @connect      r1-ndr.ykt.cbern.com.cn
// @connect      r2-ndr.ykt.cbern.com.cn
// @connect      r3-ndr.ykt.cbern.com.cn
// @connect      s-file-1.ykt.cbern.com.cn
// @updateURL    https://raw.githubusercontent.com/chi-xin-yan/etextbook-download-userscripts/main/%E2%80%9C%E5%9B%BD%E5%AE%B6%E4%B8%AD%E5%B0%8F%E5%AD%A6%E6%99%BA%E6%85%A7%E6%95%99%E8%82%B2%E5%B9%B3%E5%8F%B0%E2%80%9D%E6%95%99%E6%9D%90%E4%B8%8B%E8%BD%BD%E5%8A%A9%E6%89%8B.user.js
// @downloadURL  https://raw.githubusercontent.com/chi-xin-yan/etextbook-download-userscripts/main/%E2%80%9C%E5%9B%BD%E5%AE%B6%E4%B8%AD%E5%B0%8F%E5%AD%A6%E6%99%BA%E6%85%A7%E6%95%99%E8%82%B2%E5%B9%B3%E5%8F%B0%E2%80%9D%E6%95%99%E6%9D%90%E4%B8%8B%E8%BD%BD%E5%8A%A9%E6%89%8B.user.js
// @run-at       document-idle
// @grant        GM_download
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==

(function () {
    'use strict';

    var VERSION = '2.6.7';
    var LOG_PREFIX = '[教材下载 v' + VERSION + '] ';
    // 双通道日志：① 沙箱自身 console（桌面 Tampermonkey 等）；② 动态 <script> 在页面
    // 主世界打日志——iOS 的 Userscripts/Stay 把脚本隔离在沙箱里，其 console 不进页面，
    // Eruda 这类注入主世界的工具只能看到②
    function emit(kind, parts) {
        try { console[kind].apply(console, parts); } catch (e) {}
        try {
            var s = document.createElement('script');
            s.textContent = 'console["' + kind + '"].apply(console,' +
                JSON.stringify(parts).replace(/</g, '\\u003c') + ');';
            (document.head || document.documentElement).appendChild(s);
            setTimeout(function () { s.remove(); }, 0);
        } catch (e2) {}
    }
    function log(msg) { emit('log', [LOG_PREFIX + msg]); }
    function logErr(msg, e) { emit('error', [LOG_PREFIX + msg + (e && e.message ? '：' + e.message : '')]); }
    log('脚本已加载');

    // ===== 设置：是否使用代理下载（GM 优先 / 仅代理），GM 菜单切换，GM 存储持久化 =====
    var SETTING_KEY = 'ndr_proxy_only';
    function getProxyOnly() {
        try {
            if (typeof GM_getValue === 'function') {
                var v = GM_getValue(SETTING_KEY);
                if (v === undefined || v === null) return true; // 默认：仅代理下载
                return !!v;
            }
        } catch (e) {}
        return true; // 无 GM 存储时同样默认仅代理
    }
    function setProxyOnly(v) {
        try {
            if (typeof GM_setValue === 'function') { GM_setValue(SETTING_KEY, !!v); }
        } catch (e) {}
    }
    function registerMenu() {
        if (typeof GM_registerMenuCommand !== 'function') {
            log('GM_registerMenuCommand 不可用，设置菜单未注册');
            return;
        }
        var proxyOnly = getProxyOnly();
        // 勾标当前模式；切换后勾的挪动在下次打开页面时更新，模式本身即时生效
        GM_registerMenuCommand((proxyOnly ? '' : '✓ ') + '经由油猴脚本管理器下载（GM_download）', function () {
            if (!proxyOnly) { log('当前已是经由油猴脚本管理器下载，无需切换'); return; }
            setProxyOnly(false);
            log('下载模式已切换为：经由油猴脚本管理器下载（菜单勾标下次打开页面时更新）');
        });
        GM_registerMenuCommand((proxyOnly ? '✓ ' : '') + '经网页代理下载', function () {
            if (proxyOnly) { log('当前已是经网页代理下载，无需切换'); return; }
            setProxyOnly(true);
            log('下载模式已切换为：经网页代理下载（菜单勾标下次打开页面时更新）');
        });
    }
    registerMenu();

    // ===== 图标（Google Material Symbols「download」/ Apache 2.0）=====
    var ICON_PATH = 'M480-320 280-520l56-58 104 104v-326h80v326l104-104 56 58-200 200ZM240-160q-33 0-56.5-23.5T160-240v-120h80v120h480v-120h80v120q0 33-23.5 56.5T720-160H240Z';
    var ICON_URI = 'data:image/svg+xml,' + encodeURIComponent(
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 -960 960 960'>" +
        "<path fill='#ffffff' d='" + ICON_PATH + "'/></svg>");

    // 列表按钮的图标结构（与初始 innerHTML 相同；下载态文字会抹掉它，完成/失败后由此恢复）
    var LIST_BTN_SVG = '<svg viewBox="0 -960 960 960"><path d="' + ICON_PATH + '"/></svg>';

    // ===== 地址与数据 =====
    function toPublic(privateUrl) {
        return privateUrl.replace(/^https:\/\/[^/]+/, 'https://r1-ndr.ykt.cbern.com.cn');
    }
    function detailsOf(contentId) {
        return fetch('https://s-file-1.ykt.cbern.com.cn/zxx/ndrv2/resources/tch_material/details/' + contentId + '.json')
            .then(function (r) { return r.json(); });
    }
    // 详情 JSON → 源 PDF 私有地址（r1/r2/r3-ndr-private 原样，不去 -private）
    function privateUrlFromDetails(d) {
        var t = (d.ti_items || []).filter(function (x) {
            return x.ti_file_flag === 'source' && x.ti_format === 'pdf';
        })[0];
        if (!t || !(t.ti_storages || []).length) throw new Error('详情中无 PDF 资源');
        return t.ti_storages[0];
    }

    // ===== 代理下载资源限制 =====
    var MAX_ACTIVE_REQUESTS = 16;
    var activeRequests = 0;
    var requestWaiters = [];

    function pumpRequestWaiters() {
        while (activeRequests < MAX_ACTIVE_REQUESTS && requestWaiters.length) {
            var waiter = requestWaiters.shift();
            if (waiter.cancelled || waiter.isStopped()) {
                waiter.cancelled = true;
                waiter.removePending();
                waiter.resolve(null);
                continue;
            }
            waiter.granted = true;
            activeRequests++;
            waiter.removePending();
            waiter.resolve(function () {
                if (waiter.released) return;
                waiter.released = true;
                activeRequests--;
                pumpRequestWaiters();
            });
        }
    }

    function acquireRequestSlot(isStopped, pendingWaiters) {
        return new Promise(function (resolve) {
            var waiter = {
                resolve: resolve,
                isStopped: isStopped,
                cancelled: false,
                granted: false,
                released: false,
                removePending: function () {
                    var i = pendingWaiters.indexOf(waiter);
                    if (i !== -1) pendingWaiters.splice(i, 1);
                }
            };
            waiter.cancel = function () {
                if (waiter.granted || waiter.cancelled) return;
                waiter.cancelled = true;
                var i = requestWaiters.indexOf(waiter);
                if (i !== -1) requestWaiters.splice(i, 1);
                waiter.removePending();
                waiter.resolve(null);
            };
            pendingWaiters.push(waiter);
            if (activeRequests < MAX_ACTIVE_REQUESTS) {
                waiter.granted = true;
                activeRequests++;
                waiter.removePending();
                resolve(function () {
                    if (waiter.released) return;
                    waiter.released = true;
                    activeRequests--;
                    pumpRequestWaiters();
                });
            } else {
                requestWaiters.push(waiter);
            }
        });
    }

    var browserSaveQueue = [];
    var browserSaveBusy = false;
    function cancelQueuedBrowserSave(task) {
        var i = browserSaveQueue.indexOf(task);
        if (i === -1) return false;
        browserSaveQueue.splice(i, 1);
        return true;
    }
    function pumpBrowserSaveQueue() {
        if (browserSaveBusy || !browserSaveQueue.length) return;
        browserSaveBusy = true;
        var task = browserSaveQueue.shift();
        var url = null;
        var a = null;
        var clicked = false;
        try {
            url = URL.createObjectURL(task.file);
            a = document.createElement('a');
            a.href = url;
            a.download = task.name;
            document.body.appendChild(a);
            a.click();
            clicked = true;
            task.started();
        } catch (e) {
            task.failed(e);
        } finally {
            if (a) a.remove();
            if (clicked) setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
            else if (url) URL.revokeObjectURL(url);
            // The browser exposes no completion event for an anchor-triggered download.
            // Space out submissions so several completed books are not triggered together.
            setTimeout(function () {
                browserSaveBusy = false;
                pumpBrowserSaveQueue();
            }, 1000);
        }
    }
    function enqueueBrowserSave(task) {
        browserSaveQueue.push(task);
        pumpBrowserSaveQueue();
    }

    // ===== 登录凭证的 MAC 签名（chunk-uc-4d4ca6ab.js 同款算法，端到端验证 206）=====
    // 凭证：localStorage["ND_UC_AUTH-<appid>&ncet-xedu&token"] → {value: JSON字符串, expire}
    // value 再解析后含 access_token / mac_key / diff
    function macAuthHeader(url, method) {
        return new Promise(function (resolve) {
            var key = null;
            for (var i = 0; i < localStorage.length; i++) {
                var k = localStorage.key(i);
                if (/ND_UC_AUTH-.+&token$/.test(k)) { key = k; break; }
            }
            if (!key) { log('未找到登录凭证（ND_UC_AUTH），MAC 签名不可用，将只走公网'); return resolve(null); }
            var raw, inner;
            try {
                raw = JSON.parse(localStorage.getItem(key));
                inner = JSON.parse(raw.value);
            } catch (e) { log('登录凭证解析失败，MAC 签名不可用'); return resolve(null); }
            if (!inner || !inner.access_token || !inner.mac_key) { log('登录凭证缺少 access_token/mac_key，MAC 签名不可用'); return resolve(null); }

            var u = new URL(url);
            var relative = u.pathname + (u.search || '');
            var authority = u.host;
            var diff = parseInt(inner.diff || 0, 10) || 0;
            var ts = Date.now() + diff;
            var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
            var rand = '';
            for (var j = 0; j < 8; j++) rand += chars[Math.floor(Math.random() * 26)];
            var nonce = ts + ':' + rand;
            var normalized = nonce + '\n' + method.toUpperCase() + '\n' + relative + '\n' + authority + '\n';
            var enc = new TextEncoder();
            crypto.subtle.importKey('raw', enc.encode(inner.mac_key),
                    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
                .then(function (ck) { return crypto.subtle.sign('HMAC', ck, enc.encode(normalized)); })
                .then(function (sig) {
                    var b64 = btoa(String.fromCharCode.apply(null, new Uint8Array(sig)));
                    log('MAC 签名头已构造');
                    resolve('MAC id="' + inner.access_token + '",nonce="' + nonce + '",mac="' + b64 + '"');
                })
                .catch(function () { resolve(null); }); // 任何异常一律回退为无头（走公网）
        });
    }

    // ===== 统一下载决策（详情页与列表页按钮共用）=====
    // 1) GM_download 可用 → 浏览器下载管理器（私有直链 + X-ND-AUTH 签名头 + 干净文件名）
    // 2) 否则/失败 → 代理链：公网镜像（匿名）→ 401/403 时私有镜像 + MAC 签名头
    //    保存：new File(数据块, 干净文件名, octet-stream) → 顶层锚点点击（实测顶层 + octet-stream = 下载）
    // ui: {onp(frac, got, totalBytes), onphase(text), done(), fail(err), cancelled(), onhandle(h)}；
    // 进度 UI 只属于代理路线
    // onhandle 在启动时同步交付取消句柄 { cancel() }；GM 路径交付 { cancel: null }
    // （下载由浏览器管理器接管，脚本无法取消，调用方须按 cancel 缺失处理）
    // 教训：句柄绝不能包在 Promise 里交付——曾因 macChain 把句柄藏在 resolve 值中，
    // st.handle 拿到的是 Promise，cancel() 调用抛 TypeError，取消完全失效
    function tryGmThenProxy(priv, pub, name, ui, authHeader) {
        log('点击下载：' + name + '；浏览器下载器（GM_download）=' + (typeof GM_download));
        if (getProxyOnly()) {
            log('下载模式为“经网页代理下载”，跳过浏览器下载器');
        } else if (typeof GM_download === 'function') {
            try {
                var det = { url: priv, name: name,
                            onerror: function () { log('浏览器下载器下载出错，改走网页代理'); macChain(priv, pub, name, ui, authHeader); } };
                if (authHeader) det.headers = { 'X-ND-AUTH': authHeader };
                GM_download(det);
                log('已交由浏览器下载器下载（私有直链 + 签名头）');
                if (ui.onhandle) ui.onhandle({ cancel: null });
                // 已成功转交给浏览器下载器 → 立即收尾显示打勾，不再停留省略号
                // （后续真正下载由浏览器管理器接管，脚本无从得知完成时间）
                if (ui.done) ui.done();
                return;
            } catch (e) { /* GM 抛异常 → 代理链 */ }
        } else {
            log('浏览器下载器不可用（GM_download 缺失），改走网页代理');
        }
        macChain(priv, pub, name, ui, authHeader);
    }
    function macChain(priv, pub, name, ui, authHeader) {
        log('走代理链：先试公网镜像');
        var cands = [{ url: pub, authenticated: false }];
        if (authHeader) {
            cands.push({ url: priv, authenticated: true, fallbackAuth: authHeader });
        }
        var aborted = false;
        var stopped = false;
        var terminal = false;
        var controllers = [];
        var readers = [];
        var pendingWaiters = [];
        var got = 0;
        var queuedSave = null;

        function isStopped() { return aborted || stopped; }
        function removeItem(list, item) {
            var i = list.indexOf(item);
            if (i !== -1) list.splice(i, 1);
        }
        function cancelResponseBody(response) {
            try {
                if (!response.body) return;
                var cancellation = response.body.cancel();
                if (cancellation && cancellation.catch) cancellation.catch(function () {});
            } catch (e) {}
        }
        function stopTransfers() {
            stopped = true;
            pendingWaiters.slice().forEach(function (waiter) { waiter.cancel(); });
            controllers.slice().forEach(function (controller) {
                try { controller.abort(); } catch (e) {}
            });
            readers.slice().forEach(function (reader) {
                try {
                    var cancellation = reader.cancel();
                    if (cancellation && cancellation.catch) cancellation.catch(function () {});
                } catch (e) {}
            });
        }
        function finishCancelled() {
            if (terminal) return;
            terminal = true;
            log('已取消：' + name);
            if (ui.cancelled) ui.cancelled();
        }
        function finishFailed(e) {
            if (terminal) return;
            terminal = true;
            logErr('代理链失败：' + name, e);
            if (ui.fail) ui.fail(e);
        }
        var handle = {
            cancel: function () {
                if (terminal) return;
                aborted = true;
                stopTransfers();
                if (queuedSave && cancelQueuedBrowserSave(queuedSave)) {
                    queuedSave = null;
                    finishCancelled();
                }
            }
        };
        if (ui.onhandle) ui.onhandle(handle);

        function requestResponse(candidateIndex, range) {
            if (isStopped()) return Promise.reject({ cancelled: true });
            if (candidateIndex >= cands.length) {
                return Promise.reject(new Error('所有通道均失败（该书可能在平台上已下架或无访问权限）'));
            }
            return acquireRequestSlot(isStopped, pendingWaiters).then(function (release) {
                if (!release || isStopped()) {
                    if (release) release();
                    return Promise.reject({ cancelled: true });
                }
                var candidate = cands[candidateIndex];
                var controller = typeof AbortController === 'function' ? new AbortController() : null;
                if (controller) controllers.push(controller);
                var released = false;
                function finishRequest() {
                    if (released) return;
                    released = true;
                    if (controller) removeItem(controllers, controller);
                    release();
                }
                var headers = {};
                if (range) headers.Range = range;
                var init = { method: 'GET', headers: headers };
                if (controller) init.signal = controller.signal;
                var authPromise = candidate.authenticated
                    ? macAuthHeader(candidate.url, 'GET').then(function (freshAuth) {
                        return freshAuth || candidate.fallbackAuth;
                    })
                    : Promise.resolve(null);
                return authPromise.then(function (header) {
                    if (isStopped()) throw { cancelled: true };
                    if (header) init.headers['X-ND-AUTH'] = header;
                    return fetch(candidate.url, init);
                }).then(function (res) {
                    if (isStopped()) {
                        cancelResponseBody(res);
                        throw { cancelled: true };
                    }
                    if ((res.status === 401 || res.status === 403) && candidateIndex + 1 < cands.length) {
                        cancelResponseBody(res);
                        finishRequest();
                        log('公网镜像 HTTP ' + res.status + '，改走私有镜像 + MAC 签名头');
                        return requestResponse(candidateIndex + 1, range);
                    }
                    if (!res.ok && res.status !== 206) {
                        cancelResponseBody(res);
                        throw new Error('HTTP ' + res.status);
                    }
                    return { response: res, finish: finishRequest };
                }).catch(function (e) {
                    finishRequest();
                    if (isStopped() && !(e && e.cancelled)) {
                        return Promise.reject({ cancelled: true });
                    }
                    return Promise.reject(e);
                });
            });
        }

        function discardResponse(ctx) {
            cancelResponseBody(ctx.response);
            ctx.finish();
        }

        function consumeResponse(ctx, expectedBytes, totalBytes, reportProgress) {
            var response = ctx.response;
            var chunks = [];
            var received = 0;
            var reader;
            try {
                reader = response.body && response.body.getReader ? response.body.getReader() : null;
            } catch (e) {
                ctx.finish();
                return Promise.reject(e);
            }
            if (reader) readers.push(reader);

            function close() {
                if (reader) removeItem(readers, reader);
                ctx.finish();
            }
            function recordProgress(bytes) {
                if (!reportProgress) return;
                got += bytes;
                if (ui.onp) {
                    ui.onp(totalBytes > 0 ? got / totalBytes : -1, got, totalBytes);
                }
            }
            function validateSize() {
                if (expectedBytes !== null && received !== expectedBytes) {
                    throw new Error('分段数据长度不符：预期 ' + expectedBytes + ' 字节，实际 ' + received + ' 字节');
                }
            }
            if (!reader) {
                return response.blob().then(function (blob) {
                    if (isStopped()) throw { cancelled: true };
                    received = blob.size;
                    validateSize();
                    recordProgress(received);
                    return blob;
                }).then(function (blob) {
                    close();
                    return blob;
                }, function (e) {
                    close();
                    if (isStopped()) throw { cancelled: true };
                    throw e;
                });
            }

            function pump() {
                if (isStopped()) return Promise.reject({ cancelled: true });
                return reader.read().then(function (part) {
                    if (isStopped()) throw { cancelled: true };
                    if (part.done) return null;
                    chunks.push(part.value);
                    received += part.value.length;
                    recordProgress(part.value.length);
                    return pump();
                });
            }
            return pump().then(function () {
                validateSize();
                return new Blob(chunks);
            }).then(function (blob) {
                close();
                return blob;
            }, function (e) {
                try {
                    var cancellation = reader.cancel();
                    if (cancellation && cancellation.catch) cancellation.catch(function () {});
                } catch (cancelError) {}
                close();
                if (isStopped()) throw { cancelled: true };
                throw e;
            });
        }

        function contentLength(response) {
            var value = parseInt(response.headers.get('content-length') || '0', 10);
            return value > 0 ? value : 0;
        }
        function contentRangeMatches(response, start, end, total) {
            var value = response.headers.get('content-range') || '';
            var match = value.match(/^bytes\s+(\d+)-(\d+)\/(\d+)$/i);
            return !!match && parseInt(match[1], 10) === start &&
                parseInt(match[2], 10) === end && parseInt(match[3], 10) === total;
        }

        function fetchWholeFile() {
            return requestResponse(0, null).then(function (ctx) {
                if (ctx.response.status === 206) {
                    discardResponse(ctx);
                    throw new Error('服务器未提供完整文件响应（HTTP 206）');
                }
                return consumeResponse(ctx, null, contentLength(ctx.response), true)
                    .then(function (blob) {
                        return new File([blob], name, { type: 'application/octet-stream' });
                    });
            });
        }

        function fetchRanges(totalBytes, threadCount) {
            var ranges = [];
            var baseSize = Math.floor(totalBytes / threadCount);
            var extraBytes = totalBytes % threadCount;
            var start = 0;
            for (var i = 0; i < threadCount; i++) {
                var size = baseSize + (i < extraBytes ? 1 : 0);
                ranges.push({ start: start, end: start + size - 1 });
                start += size;
            }
            log('开始下载：' + (totalBytes / 1048576).toFixed(1) +
                'MB，' + (threadCount === 1 ? '单线程' : threadCount + ' 线程'));
            var parts = new Array(threadCount);
            var jobs = ranges.map(function (range, index) {
                return requestResponse(0, 'bytes=' + range.start + '-' + range.end)
                    .then(function (ctx) {
                        if (ctx.response.status !== 206 ||
                            !contentRangeMatches(ctx.response, range.start, range.end, totalBytes)) {
                            discardResponse(ctx);
                            throw new Error('服务器返回的分段范围无效');
                        }
                        return consumeResponse(ctx, range.end - range.start + 1, totalBytes, true)
                            .then(function (blob) { parts[index] = blob; });
                    });
            });
            return Promise.all(jobs).then(function () {
                if (isStopped()) throw { cancelled: true };
                return new File(parts, name, { type: 'application/octet-stream' });
            }).catch(function (e) {
                stopTransfers();
                throw e;
            });
        }

        function queueSave(file) {
            if (isStopped()) throw { cancelled: true };
            queuedSave = {
                file: file,
                name: name,
                started: function () {
                    if (terminal) return;
                    terminal = true;
                    log('已提交浏览器下载：' + name + '（' +
                        (file.size / 1048576).toFixed(1) + 'MB）');
                    if (ui.done) ui.done();
                },
                failed: finishFailed
            };
            enqueueBrowserSave(queuedSave);
        }

        requestResponse(0, 'bytes=0-0').then(function (ctx) {
            if (ctx.response.status === 200) {
                log('服务器不支持 Range，改用单线程下载');
                return consumeResponse(ctx, null, contentLength(ctx.response), true)
                    .then(function (blob) {
                        return new File([blob], name, { type: 'application/octet-stream' });
                    });
            }
            if (ctx.response.status !== 206) {
                discardResponse(ctx);
                throw new Error('Range 探测失败：HTTP ' + ctx.response.status);
            }
            var match = (ctx.response.headers.get('content-range') || '')
                .match(/^bytes\s+0-0\/(\d+)$/i);
            var totalBytes = match ? parseInt(match[1], 10) : 0;
            if (!totalBytes) {
                discardResponse(ctx);
                log('无法读取 Range 总长度，改用单线程下载');
                return fetchWholeFile();
            }
            return consumeResponse(ctx, 1, totalBytes, false).then(function () {
                return fetchRanges(totalBytes, 1);
            });
        }).then(function (file) {
            if (ui.onphase) ui.onphase('保存');
            queueSave(file);
        }).catch(function (e) {
            if (e && e.cancelled || aborted) {
                finishCancelled();
                return;
            }
            stopTransfers();
            finishFailed(e);
        });
    }

    // ===== 分支一：教材详情页（/tchMaterial/detail?...contentId=...）=====
    // 按钮：“全屏授课”左侧，克隆其类名管线（站点类名带构建哈希，运行时克隆才构建免疫），
    // 图标换 Material 下载、文字“下载”、绿色内联覆盖。
    // 站点是 SPA：进入页面时若不在该路由，脚本不会重新加载——故整体改为按路由分发，
    // 首次进入某分支时才执行其初始化（见文件末尾 dispatch）。
    var startedDetail = false, startedList = false, lastDetailKey = '';
    function startDetail() {
        if (startedDetail) return;
        startedDetail = true;
        var contentId = new URLSearchParams(location.search).get('contentId');
        if (!contentId) return;

        // 详情页下载状态（与列表页状态表同构）：取消 + 防误触共用逻辑
        var dst = { state: 'idle', startedAt: 0, handle: null };
        log('详情页分支：contentId=' + contentId);

        var GREEN = '#2e9e44';
        // 悬停色 = 基础色各通道向白色移动 15%，与站点 rgb(30,98,236)→rgb(64,121,239) 的算法一致
        var GREEN_HOVER = '#4dad60';

        function findTeachRoot() {
            // “全屏授课”文字的叶子节点 → 向上找可点击的根 div
            var leaf = null;
            var all = document.querySelectorAll('span,div,a,button');
            for (var i = 0; i < all.length; i++) {
                if ((all[i].textContent || '').trim() === '全屏授课' && all[i].children.length === 0) {
                    leaf = all[i]; break;
                }
            }
            if (!leaf) return null;
            var el = leaf.parentElement;
            while (el && el !== document.body) {
                if ((typeof el.className === 'string') &&
                    /to-teach|play-warpper/.test(el.className)) return el;
                el = el.parentElement;
            }
            return leaf.parentElement; // 兜底：文字的直接父级
        }

        function buildButton(teachRoot) {
            if (document.getElementById('ndr-detail-btn')) return null;
            var mine = teachRoot.cloneNode(true);            // 同管线：类名、布局、字号全部继承
            mine.id = 'ndr-detail-btn';
            // 图标替换为 Material 下载
            var icon = mine.querySelector('img');
            if (icon) { icon.src = ICON_URI; icon.removeAttribute('srcset'); }
            // 文字替换为“下载”
            var texts = mine.querySelectorAll('span');
            for (var i = 0; i < texts.length; i++) {
                if ((texts[i].textContent || '').trim() === '全屏授课') texts[i].textContent = '下载';
            }
            // 配色与悬停：照抄站点“全屏授课”的实现方式——
            // 基础色写在元素规则上，悬停变体写在 :hover 规则里（站点为
            // rgb(30,98,236) → :hover rgb(64,121,239)，即三通道向白色移动 15%）。
            // 绿色同样取 15% 变浅：#2e9e44(46,158,68) → #4dad60(77,173,96)。
            // 关键：不能用内联样式设背景色，内联优先级高于 :hover 规则，会把悬停效果吃掉。
            var css = document.createElement('style');
            css.textContent =
                '#ndr-detail-btn{background-color:' + GREEN + ';color:#fff;margin-right:10px;}' +
                '#ndr-detail-btn:hover{background-color:' + GREEN_HOVER + ';}';
            document.head.appendChild(css);
            return mine;
        }

        function wireButton(btn) {
            btn.addEventListener('click', function () {
                if (dst.state === 'connecting' || dst.state === 'downloading') {
                    // 取消：距开始已过 0.5 秒（防误触）
                    if (dst.handle && typeof dst.handle.cancel === 'function') {
                        if (Date.now() - dst.startedAt < 500) return;
                        log('用户取消下载：' + contentId);
                        dst.handle.cancel();
                        return;
                    }
                    log('浏览器下载器的下载无法由脚本取消，请等待完成'); // GM 路径如实能力边界
                    return;
                }
                if (dst.state !== 'idle') return; // 刚完成/刚失败短暂停留
                dst.state = 'connecting';
                dst.startedAt = Date.now();
                var label = btn.querySelector('span');
                var idle = label ? label.textContent : '';
                function setText(t) { if (label) label.textContent = t; }
                setText('…');
                detailsOf(contentId).then(function (dt) {
                    // 文件名结构：<书名>_<出版社名>_<资源UUID前8位>.pdf
                    // （书名可能重名；UUID 取第一段"-"之前的前 8 位，如 7babfb85，
                    //   冲突概率可忽略且短得多；极小概率撞车由用户手动改名兜底）
                    var pubName = (dt.provider_list && dt.provider_list[0] && dt.provider_list[0].name) || '';
                    var name = (dt.title || dt.global_title || contentId) +
                        (pubName ? '_' + pubName : '') + '_' + contentId.split('-')[0] + '.pdf';
                    var priv = privateUrlFromDetails(dt);
                    return macAuthHeader(priv, 'GET').then(function (authHeader) {
                        tryGmThenProxy(priv, toPublic(priv), name, {
                            onp: function (frac, got) {
                                setText(frac >= 0 ? Math.round(frac * 100) + '%' : Math.round(got / 1048576) + 'MB');
                            },
                            done: function () {
                                dst.state = 'idle';
                                setText('✓');
                                setTimeout(function () { setText(idle); }, 3500);
                            },
                            fail: function (e) {
                                dst.state = 'idle';
                                setText('×');
                                btn.title = '下载失败：' + (e && e.message ? e.message : e);
                                setTimeout(function () { setText(idle); btn.title = '下载整本教材 PDF'; }, 4000);
                            },
                            cancelled: function () {   // 用户取消：立即复原为“下载”
                                dst.state = 'idle';
                                setText(idle);
                            },
                            onhandle: function (h) { dst.handle = h; }
                        }, authHeader);
                    });
                }).catch(function (e) {
                    logErr('获取资源信息失败', e);
                    dst.state = 'idle';
                    setText('×');
                    btn.title = '获取资源信息失败：' + (e && e.message ? e.message : e);
                    setTimeout(function () { setText(idle); }, 4000);
                });
            });
            btn.title = '下载整本教材 PDF';
        }

        function enhance() {
            var teach = findTeachRoot();
            if (!teach) return false;
            if (document.getElementById('ndr-detail-btn')) return true;
            var mine = buildButton(teach);
            if (!mine) return true;
            wireButton(mine);
            teach.parentElement.insertBefore(mine, teach); // “全屏授课”左侧
            log('详情页“下载”按钮已注入（“全屏授课”左侧）');
            return true;
        }
        enhance();
        var dTimer = null;
        new MutationObserver(function () { // React 重渲染会移除外来节点，自动补挂
            if (dTimer) return;
            dTimer = setTimeout(function () { dTimer = null; enhance(); }, 300);
        }).observe(document.body, { childList: true, subtree: true });
        return;
    }

    // ===== 分支二：教材列表页（/tchMaterial）：每本书封面右下角 =====
    function startList() {
        if (startedList) return;
        startedList = true;
        log('列表页分支');
        var cssDone = false;
        // ===== 下载状态注册表 =====
        // 记录每本书的下载状态：{ state, stage, frac, got, totalBytes, msg }
        // 为什么需要它：切换筛选（年级/学科等）会触发 React 重渲染，书卡连同按钮
        // 被 React 重建，按钮上正在显示的进度随 DOM 一起消失，但后台下载仍在跑。
        // 下载进度统一写进这张表；enhance() 重建按钮时，若书中途下载则恢复显示并挂上
        // 新按钮的 DOM 引用（下载回调统一通过 state.el 引用当前按钮，不闭包旧节点）。
        var dl = {}; // contentId → 状态对象
        var IDLE_TEXT = ''; // 恢复闲置图标后短暂停留的占位

        function stateOf(cid) {
            if (!dl[cid]) dl[cid] = { state: 'idle' };
            return dl[cid];
        }
        function setCoverScale(img, wrap) {
            var coverWidth = img.offsetWidth || img.clientWidth || wrap.clientWidth || 0;
            if (coverWidth > 50) {
                var scale = (coverWidth / 166.25).toFixed(4);
                if (wrap.style.getPropertyValue('--ndr-s') !== scale) wrap.style.setProperty('--ndr-s', scale);
            }
        }
        function ensureRing(b, determinate, pct) {
            var ring = b.querySelector('.ndr-list-ring');
            var ringClass = 'ndr-list-ring' + (determinate ? ' determinate' : '');
            if (ring && ring.getAttribute('class') !== ringClass) {
                ring.remove();
                ring = null;
            }
            if (!ring) {
                var ns = 'http://www.w3.org/2000/svg';
                ring = document.createElementNS(ns, 'svg');
                ring.setAttribute('class', ringClass);
                ring.setAttribute('viewBox', '0 0 64 64');
                ring.innerHTML =
                    '<circle class="track" cx="32" cy="32" r="30" fill="none" stroke-width="4"/>' +
                    '<circle class="arc" cx="32" cy="32" r="30" fill="none" stroke-width="4"/>';
                b.insertBefore(ring, b.firstChild);
                var text = document.createElement('div');
                text.className = 'ndr-list-ring-text';
                b.appendChild(text);
            }
            var textEl = b.querySelector('.ndr-list-ring-text');
            if (!textEl) {
                textEl = document.createElement('div');
                textEl.className = 'ndr-list-ring-text';
                b.appendChild(textEl);
            }
            if (determinate) {
                var arc = ring.querySelector('.arc');
                arc.style.strokeDasharray = '188.5';
                arc.style.strokeDashoffset = String(188.5 * (1 - pct / 100));
            }
            return textEl;
        }
        // 把状态对象的当前值刷到按钮 DOM
        // 注意：进行中/完成/失败态一律不设 disabled——禁用按钮不派发 click 事件，
        // 会把"再次点击=取消"的点击整个吞掉（取消失效的根因之一）
        function render(b, st) {
            if (st.state === 'idle') {
                b.classList.remove('ndr-busy');
                b.innerHTML = LIST_BTN_SVG;
                b.disabled = false;
                b.title = '下载整本教材 PDF';
                return;
            }
            b.disabled = false;
            if (st.state === 'done') {
                b.classList.add('ndr-busy');
                b.textContent = '✓';
                b.title = '下载已提交';
            } else if (st.state === 'failed') {
                b.classList.add('ndr-busy');
                b.textContent = '×';
                b.title = st.msg || '下载失败';
            } else if (st.state === 'cancelled') {
                b.classList.remove('ndr-busy');
                b.textContent = '已取消';
                b.title = '下载已取消';
            } else {
                b.classList.add('ndr-busy');
                if (!b.querySelector('.ndr-list-ring')) b.innerHTML = '';
                if (st.state === 'downloading') {
                    var determinate = st.frac >= 0;
                    var pct = determinate ? Math.max(0, Math.min(100, Math.round(st.frac * 100))) : 0;
                    var text = ensureRing(b, determinate, pct);
                    if (determinate && st.totalBytes > 0) {
                        text.innerHTML = '<span class="percent">' + pct + '%</span>' +
                            '<span class="size">共 ' + Math.round(st.totalBytes / 1048576) + ' MB</span>';
                    } else {
                        text.textContent = Math.round(st.got / 1048576) + 'MB';
                    }
                    b.title = '下载中，再次点击取消';
                } else {
                    var text = ensureRing(b, false, 0);
                    text.textContent = st.stage || '…';
                    b.title = st.stage || '正在准备下载';
                }
            }
        }

        function enhance() {
            if (!cssDone) {
                var css = document.createElement('style');
                css.textContent =
                    '.ndr-list-btn{position:absolute;bottom:calc(6px*var(--ndr-s,1));right:calc(6px*var(--ndr-s,1));' +
                      'width:calc(64px*var(--ndr-s,1));height:calc(64px*var(--ndr-s,1));' +
                      'border-radius:calc(32px*var(--ndr-s,1));display:inline-flex;align-items:center;justify-content:center;' +
                      'cursor:pointer;background:rgba(0,0,0,.25);border:none;padding:0;color:rgba(255,255,255,.8);' +
                      'font-size:calc(16px*var(--ndr-s,1));line-height:1;font-family:sans-serif;' +
                      '-webkit-appearance:none;appearance:none;' +
                      'transition:background .15s,color .15s;z-index:5}' +
                    '.ndr-list-btn.ndr-busy{color:rgba(255,255,255,.9)!important}' +
                    '.ndr-list-btn:hover,.ndr-list-btn:active,.ndr-list-btn.ndr-busy{background:rgba(0,0,0,.5)!important}' +
                    '.ndr-list-btn svg{width:59.375%;height:59.375%;fill:currentColor}' +
                    '@keyframes ndr-list-spin{to{transform:rotate(360deg)}}' +
                    '@keyframes ndr-list-sweep{0%{stroke-dasharray:2 186.5}50%{stroke-dasharray:141.4 47.1}' +
                    '100%{stroke-dasharray:2 186.5}}' +
                    '.ndr-list-btn .ndr-list-ring{position:absolute;inset:0;margin:auto;width:100%;height:100%;' +
                    'pointer-events:none;animation:ndr-list-spin 1.334s linear infinite;transform-origin:50% 50%}' +
                    '.ndr-list-btn .ndr-list-ring .track{stroke:rgba(255,255,255,.18)}' +
                    '.ndr-list-btn .ndr-list-ring .arc{stroke:#fff;animation:ndr-list-sweep 5.332s ease-in-out infinite}' +
                    '.ndr-list-btn .ndr-list-ring.determinate{animation:none;transform:rotate(-90deg)}' +
                    '.ndr-list-btn .ndr-list-ring.determinate .arc{animation:none;transition:stroke-dashoffset .2s linear}' +
                    '.ndr-list-btn .ndr-list-ring-text{position:absolute;inset:0;display:flex;flex-direction:column;' +
                    'align-items:center;justify-content:center;text-align:center;pointer-events:none;' +
                    'font-size:max(calc(16px*var(--ndr-s,1)),10px)}' +
                    '.ndr-list-btn .ndr-list-ring-text .percent{font-size:max(calc(15px*var(--ndr-s,1)),10px);line-height:1.25}' +
                    '.ndr-list-btn .ndr-list-ring-text .size{font-size:max(calc(9px*var(--ndr-s,1)),7px);line-height:1.3;opacity:.8}';
                document.head.appendChild(css);
                cssDone = true;
            }
            var imgs = document.querySelectorAll('img[src*="esp/assets"]');
            var added = 0;
            for (var i = 0; i < imgs.length; i++) {
                var m = imgs[i].src.match(/esp\/assets\/([0-9a-f-]{36})\./);
                if (!m) continue;
                var wrap = imgs[i].closest('[class*="cover_wrapper"]') || imgs[i].parentElement;
                if (!wrap) continue;
                if (getComputedStyle(wrap).position === 'static') wrap.style.position = 'relative';
                var cover = wrap.querySelector('img:not([class*="blur"])') || imgs[i];
                setCoverScale(cover, wrap);
                if (!cover.complete && !cover.__ndrScaleOnLoad) {
                    cover.__ndrScaleOnLoad = true;
                    cover.addEventListener('load', function () {
                        cover.__ndrScaleOnLoad = false;
                        setCoverScale(cover, wrap);
                    }, { once: true });
                }
                if (wrap.getAttribute('data-ndr')) continue;
                var cid = m[1];
                wrap.setAttribute('data-ndr', cid);
                var btn = document.createElement('button');
                btn.className = 'ndr-list-btn';
                btn.title = '下载整本教材 PDF';
                btn.innerHTML = LIST_BTN_SVG;
                var st = stateOf(cid);
                st.el = btn; // 状态表始终指向当前存活的按钮（重渲染后指向新按钮）
                render(btn, st); // 恢复进行中的下载显示（切换筛选回来时进度不丢）
                btn.addEventListener('click', function (ev) {
                    ev.stopPropagation(); // 防止点击冒泡到书卡链接导致跳转详情页（并干扰取消测试）
                    var b = ev.currentTarget;
                    var bookId = b.parentElement.getAttribute('data-ndr');
                    var st = stateOf(bookId);
                    if (st.state === 'connecting' || st.state === 'downloading' || st.state === 'processing') {
                        // 取消：距开始已过 0.5 秒（防误触）
                        if (st.handle && typeof st.handle.cancel === 'function') {
                            if (Date.now() - (st.startedAt || 0) < 500) { render(b, st); return; }
                            log('用户取消下载：' + bookId);
                            st.handle.cancel();
                            return;
                        }
                        log('浏览器下载器的下载无法由脚本取消，请等待完成'); // GM 路径如实能力边界
                        render(b, st);
                        return;
                    }
                    if (st.state !== 'idle') { // 刚完成/刚失败：恢复显示即可
                        render(b, st);
                        return;
                    }
                    st.state = 'connecting';
                    st.stage = '获取';
                    st.frac = -1;
                    st.got = 0;
                    st.totalBytes = 0;
                    st.handle = null;
                    st.msg = '';
                    st.el = b;
                    st.startedAt = Date.now();
                    render(b, st);
                    detailsOf(bookId).then(function (dt) {
                        // 文件名结构：<书名>_<出版社名>_<资源UUID前8位>.pdf
                        var pubName = (dt.provider_list && dt.provider_list[0] && dt.provider_list[0].name) || '';
                        var name = (dt.title || dt.global_title || bookId) +
                            (pubName ? '_' + pubName : '') + '_' + bookId.split('-')[0] + '.pdf';
                        var priv = privateUrlFromDetails(dt);
                        st.stage = '连接';
                        if (st.el && st.el.isConnected) render(st.el, st);
                        macAuthHeader(priv, 'GET').then(function (authHeader) {
                            tryGmThenProxy(priv, toPublic(priv), name, {
                                onp: function (frac, got, totalBytes) {
                                    if (st.state !== 'connecting' && st.state !== 'downloading') return;
                                    st.state = 'downloading';
                                    st.frac = frac; st.got = got; st.totalBytes = totalBytes || 0;
                                    if (st.el && st.el.isConnected) render(st.el, st);
                                },
                                onphase: function (stage) {
                                    st.state = 'processing';
                                    st.stage = stage;
                                    if (st.el && st.el.isConnected) render(st.el, st);
                                },
                                done: function () {
                                    st.state = 'done';
                                    st.handle = null;
                                    if (st.el && st.el.isConnected) render(st.el, st);
                                    setTimeout(function () {
                                        st.state = 'idle';
                                        if (st.el && st.el.isConnected) render(st.el, st);
                                    }, 3500);
                                },
                                fail: function (e) {
                                    st.state = 'failed';
                                    st.handle = null;
                                    st.msg = '下载失败：' + (e && e.message ? e.message : e);
                                    if (st.el && st.el.isConnected) render(st.el, st);
                                    setTimeout(function () {
                                        st.state = 'idle';
                                        if (st.el && st.el.isConnected) render(st.el, st);
                                    }, 4000);
                                },
                                cancelled: function () {
                                    st.state = 'cancelled';
                                    st.handle = null;
                                    if (st.el && st.el.isConnected) render(st.el, st);
                                    setTimeout(function () {
                                        st.state = 'idle';
                                        if (st.el && st.el.isConnected) render(st.el, st);
                                    }, 1500);
                                },
                                onhandle: function (h) { st.handle = h; }
                            }, authHeader);
                        });
                    }).catch(function (e) {
                        logErr('获取资源信息失败', e);
                        st.state = 'failed';
                        st.handle = null;
                        st.msg = '获取资源信息失败：' + (e && e.message ? e.message : e);
                        if (st.el && st.el.isConnected) render(st.el, st);
                        setTimeout(function () {
                            st.state = 'idle';
                            if (st.el && st.el.isConnected) render(st.el, st);
                        }, 4000);
                    });
                });
                wrap.appendChild(btn);
                added++;
            }
            if (added) log('列表页新注入 ' + added + ' 个按钮');
        }
        enhance();
        var lTimer = null;
        new MutationObserver(function () { // 列表滚动/翻页加载新书时自动补按钮
            if (lTimer) return;
            lTimer = setTimeout(function () { lTimer = null; enhance(); }, 300);
        }).observe(document.body, { childList: true, subtree: true });
        window.addEventListener('resize', enhance);
        return;
    }

    // ===== 路由分发（SPA：站内切换只改地址栏，不会重新加载脚本）=====
    // 轮询检测路径变化（对所有前端路由实现都可靠），首次进入某分支时执行其初始化；
    // 分支内部各有一个 MutationObserver 持续补挂按钮，故来回切换后按钮仍会出现。
    function dispatch() {
        var p = location.pathname;
        if (/^\/tchMaterial\/detail/.test(p)) {
            var key = new URLSearchParams(location.search).get('contentId') || '';
            if (startedDetail && key === lastDetailKey) return;
            lastDetailKey = key;
            if (startedDetail) {
                // 同一会话内切到另一本书：移除旧按钮（其闭包绑定旧 contentId），重新注入
                var old = document.getElementById('ndr-detail-btn');
                if (old) old.remove();
                startedDetail = false;
            }
            startDetail();
        } else if (/^\/tchMaterial\/?$/.test(p)) {
            startList();
        }
    }
    dispatch();
    var lastRoute = location.pathname + location.search;
    setInterval(function () {
        var now = location.pathname + location.search;
        if (now !== lastRoute) { lastRoute = now; dispatch(); }
    }, 500);
})();
