"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createJournal = createJournal;
exports.reply = reply;
const crypto_1 = require("crypto");
const ReloadDefine_js_1 = require("./ReloadDefine.js");
/**
 * 向仍连接的浏览器返回不可缓存的结果
 * @param {Outgoing} res 响应对象
 * @param {number} status HTTP
 * @param {object} payload 响应内容
 */
function reply(res, status, payload) {
    if (res.destroyed || res.writableEnded) {
        return;
    }
    res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Cross-Origin-Resource-Policy": "same-origin",
    });
    res.end(JSON.stringify(payload));
}
/**
 * 校验本机地址、端口和请求来源
 * @param {Incoming} req 本机预览请求
 * @returns {boolean} 本机地址、端口和请求来源
 */
function local(req) {
    const { host, origin } = req.headers;
    if (!host
        || !ReloadDefine_js_1.ReloadDefine.LOOPBACK.has(req.socket.remoteAddress ?? "")
        || !/^(localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(host)) {
        return false;
    }
    if (req.socket.localPort !== Number(host.slice(host.lastIndexOf(":") + 1))) {
        return false;
    }
    if (origin && origin !== "http://" + host) {
        return false;
    }
    const site = req.headers["sec-fetch-site"];
    return !site || site === "same-origin";
}
// 历史只保留每个资源的最后一条。超出保留范围时明确通知浏览器重建基线
/**
 * 创建带版本游标的有限变更记录
 * @returns {Journal} 变更记录与请求处理接口
 */
function createJournal() {
    const epoch = (0, crypto_1.randomBytes)(16).toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.+)$/, "$1-$2-$3-$4-$5");
    const waiters = new Map();
    let scriptState = "ready" /* ScriptState.READY */;
    const latest = new Map();
    let version = 0;
    let floor = 0;
    let closed = false;
    /**
     * 状态变化只通知订阅编译进度的页面，不占用资源版本号
     * @param {ScriptState} state 最新编译状态
     */
    function setScriptState(state) {
        if (scriptState === state) {
            return;
        }
        scriptState = state;
        for (const [finish, subscribed] of waiters) {
            if (subscribed) {
                finish();
            }
        }
    }
    /**
     * 记录最新变更并唤醒所有等待者
     * @param {Change[]} changes 资源变更集合
     * @param {boolean} reset 是否要求重建基线
     */
    function publish(changes, reset) {
        if (closed) {
            return;
        }
        version++;
        if (reset) {
            floor = version;
            latest.clear();
        }
        else {
            for (const change of changes) {
                // 离线期间元数据通知被后续普通保存取代时，旧游标仍须重建
                const replaced = latest.get(change.uuid);
                if (replaced?.meta) {
                    floor = Math.max(floor, replaced.version);
                }
                latest.delete(change.uuid);
                latest.set(change.uuid, {
                    ...change,
                    version: version,
                });
                if (latest.size > ReloadDefine_js_1.ReloadDefine.HISTORY) {
                    const first = latest.values().next().value;
                    if (!first) {
                        continue;
                    }
                    latest.delete(first.uuid);
                    floor = Math.max(floor, first.version);
                }
            }
        }
        for (const finish of waiters.keys()) {
            finish();
        }
    }
    /**
     * 处理浏览器版本查询
     * @param {Incoming} req 本机预览请求
     * @param {Outgoing} res 响应对象
     */
    function handle(req, res) {
        if (closed) {
            return reply(res, 410, {});
        }
        if (!local(req)) {
            return reply(res, 403, {});
        }
        let params;
        try {
            params = new URL(req.originalUrl || req.url || "/", "http://localhost").searchParams;
        }
        catch {
            return reply(res, 400, {});
        }
        const cursor = params.get("since") ?? "0";
        const since = Number(cursor);
        if (req.method !== "GET"
            || !/^\d+$/.test(cursor)
            || !Number.isSafeInteger(since)) {
            return reply(res, 400, {});
        }
        const base = params.get("epoch");
        /**
         * 按请求游标返回最新变更，历史不足时通知页面重建
         */
        function respond() {
            if (closed) {
                return reply(res, 410, {});
            }
            const reset = base !== epoch
                || since < floor
                || since > version;
            const changes = reset || since === version
                ? []
                : [...latest.values()].filter((entry) => entry.version > since);
            reply(res, 200, {
                epoch: epoch,
                version: version,
                changes: changes,
                reset: reset,
                scriptState: scriptState,
            });
        }
        const known = params.get("scriptState");
        const subscribed = known === "ready" /* ScriptState.READY */
            || known === "busy" /* ScriptState.BUSY */
            || known === "failed" /* ScriptState.FAILED */;
        if (base !== epoch
            || (subscribed && known !== scriptState)
            || since !== version
            || params.get("wait") === "0") {
            return respond();
        }
        if (waiters.size >= ReloadDefine_js_1.ReloadDefine.MAX_WAITERS) {
            return reply(res, 429, {});
        }
        const timer = setTimeout(finish, ReloadDefine_js_1.ReloadDefine.WAIT_MS);
        /**
         * 释放当前长轮询的计时器和连接监听
         */
        function cancel() {
            clearTimeout(timer);
            res.off("close", cancel);
            waiters.delete(finish);
        }
        /**
         * 结束当前等待并唤醒调用方
         */
        function finish() {
            cancel();
            respond();
        }
        waiters.set(finish, subscribed);
        res.once("close", cancel);
    }
    /**
     * 关闭变更记录并通知浏览器恢复原生预览
     */
    function close() {
        closed = true;
        for (const finish of waiters.keys()) {
            finish();
        }
        latest.clear();
    }
    return {
        epoch: epoch,
        /**
         * 读取本次启用后的最新版本
         * @returns {number} 已发布的最高版本号
         */
        get version() {
            return version;
        },
        handle: handle,
        publish: publish,
        setScriptState: setScriptState,
        close: close,
    };
}
