"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.watch = watch;
const ReloadDefine_js_1 = require("./ReloadDefine.js");
const Script_js_1 = require("./Script.js");
const Imports_js_1 = require("./Imports.js");
const Files_js_1 = require("./Files.js");
const Requests_js_1 = require("./Requests.js");
/**
 * 创建可取消的导入任务，兼容内置 Node 14 的 Creator
 * @returns {Job["controller"]} 仅当前任务持有的取消器
 */
function readController() {
    if (typeof AbortController !== "undefined"
        && typeof AbortSignal !== "undefined"
        && typeof AbortSignal.prototype.throwIfAborted === "function") {
        return new AbortController();
    }
    const listeners = new Set();
    const signal = {
        aborted: false,
        /**
         * 在下一次读盘前检查取消状态
         */
        throwIfAborted() {
            if (signal.aborted) {
                throw new Error("导入已取消");
            }
        },
        /**
         * 注册任务取消监听
         * @param {string} _event 取消事件名
         * @param {() => void} listener 中断等待或读取的回调
         */
        addEventListener(_event, listener) {
            listeners.add(listener);
        },
        /**
         * 任务结束后解除监听
         * @param {string} _event 取消事件名
         * @param {() => void} listener 已注册的回调
         */
        removeEventListener(_event, listener) {
            listeners.delete(listener);
        },
    };
    return {
        signal: signal,
        /**
         * 终止当前任务并释放所有回调
         */
        abort() {
            signal.aborted = true;
            for (const cancel of listeners) {
                cancel();
            }
            listeners.clear();
        },
    };
}
/**
 * 校验资源广播中的标识和路径
 * @param {unknown} value 待检查的值
 * @returns {value is BroadcastInfo} 资源广播中的标识和路径
 */
function isInfo(value) {
    return (!!value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        !("isDirectory" in value && typeof value.isDirectory !== "boolean") &&
        ["url", "uuid"].every((key) => !(key in value) || typeof Reflect.get(value, key) === "string"));
}
/**
 * 限制并发读盘数量，等待导入不占名额
 * @returns {ReadLimit} 受限的读取方法
 */
function limiter() {
    const waiting = [];
    let active = 0;
    /**
     * 取得读取名额后再检查取消信号，结束时交给下一个等待者
     * @param {() => Promise<Verified | undefined>} read 读取并核验导入结果
     * @param {ReadSignal} signal 当前任务的取消信号
     * @returns {Promise<Verified | undefined>} 读取完成后返回核验结果，取消或读取失败时拒绝
     */
    async function acquire(read, signal) {
        if (active >= ReloadDefine_js_1.ReloadDefine.MAX_READS) {
            await new Promise((resolve) => waiting.push(resolve));
        }
        else {
            active++;
        }
        try {
            signal.throwIfAborted();
            return await read();
        }
        finally {
            if (waiting.length) {
                waiting.shift()?.();
            }
            else {
                active--;
            }
        }
    }
    return acquire;
}
/**
 * 注册资源与编译监听并返回清理方法
 * @param {MessageBus} message 编辑器消息接口
 * @param {(changes: Change[], reset: boolean) => void} publish 变更发布方法
 * @param {string} root 工程根目录
 * @param {(state: ScriptState) => void} notify 通知预览端编译状态变化
 * @returns {() => void} 停止监听并取消任务的回调
 */
function watch(message, publish, root = Editor.Project.path, notify) {
    const started = Date.now();
    const listeners = new Map();
    const pending = new Map();
    const previous = new Map();
    const running = new Map();
    const deferred = new Map();
    const waitingScripts = new Map();
    const verified = new Map();
    const failures = new Map();
    const rechecks = new Map();
    let timer;
    let deadline = 0;
    let settleAt = 0;
    let compilingUntil = 0;
    let reset = false;
    let scan = false;
    const processing = new Set();
    const limits = [limiter(), limiter()];
    let compileTimer;
    let releaseTimer;
    let disposed = false;
    let indexing = 0;
    /**
     * 文件写入、编译和产物校验均结束后才允许页面重建
     */
    function updateState() {
        if (disposed || !notify) {
            return;
        }
        if (compilingUntil > Date.now()
            || indexing
            || files.busy
            || queries.busy
            || (reset && !waitingScripts.size && !failures.size)) {
            return notify("busy" /* ScriptState.BUSY */);
        }
        for (const job of running.values()) {
            if (ReloadDefine_js_1.ReloadDefine.SCRIPT.test(job.data.path)) {
                return notify("busy" /* ScriptState.BUSY */);
            }
        }
        notify(waitingScripts.size ? "failed" /* ScriptState.FAILED */ : "ready" /* ScriptState.READY */);
    }
    /**
     * 在静默期或最长等待时间到达后处理变更
     * @param {number} delay 等待时间，单位毫秒
     */
    function schedule(delay = ReloadDefine_js_1.ReloadDefine.QUIET_MS) {
        if (disposed) {
            return;
        }
        const now = Date.now();
        if (!deadline) {
            deadline = now + ReloadDefine_js_1.ReloadDefine.MAX_BURST_MS;
        }
        const target = now + (reset ? Math.max(delay, ReloadDefine_js_1.ReloadDefine.RESET_MS) : delay);
        settleAt = Math.min(deadline, Math.max(settleAt, target));
        if (!timer) {
            timer = setTimeout(flush, settleAt - now);
        }
    }
    // 删除、丢失身份和超量变更只标记需要重建。新保存继续入队，绝不提前清空并确认版本
    /**
     * 标记当前基线需要重建
     */
    function invalidate() {
        reset = true;
        updateState();
        schedule();
    }
    // 只有文件监听漏报或队列容量不足时，才用一次 assets 刷新补齐无法枚举的变更
    /**
     * 合并过载事件并安排一次资源扫描
     */
    function overflow() {
        scan = true;
        invalidate();
    }
    /**
     * 新通知或删除使上一次延迟复查失效
     * @param {string} uuid 资源唯一标识
     */
    function cancelRecheck(uuid) {
        clearTimeout(rechecks.get(uuid));
        rechecks.delete(uuid);
    }
    /**
     * 补偿编译结束早于失败登记或导入结果延迟落盘的情况，每次保存只补查一次
     * @param {Change} data 仍未确认的资源
     */
    function recheck(data) {
        const { uuid } = data;
        if (rechecks.has(uuid)) {
            cancelRecheck(uuid);
            return;
        }
        if (rechecks.size >= ReloadDefine_js_1.ReloadDefine.MAX_PENDING) {
            return;
        }
        /**
         * 仅在本次计时仍有效时重新排队
         */
        function retry() {
            if (disposed || rechecks.get(uuid) !== timer) {
                return;
            }
            if (running.has(uuid) || running.size >= ReloadDefine_js_1.ReloadDefine.MAX_PENDING) {
                cancelRecheck(uuid);
                return invalidate();
            }
            const job = { data: data, controller: readController() };
            running.set(uuid, job);
            pending.set(uuid, job);
            updateState();
            schedule();
        }
        const timer = setTimeout(retry, ReloadDefine_js_1.ReloadDefine.RECHECK_MS);
        rechecks.set(uuid, timer);
    }
    /**
     * 记录导入失败并按资源类型安排补偿
     * @param {Job} job 本轮校验任务
     * @param {unknown} error 失败原因
     */
    function recover(job, error) {
        const { data } = job;
        if (ReloadDefine_js_1.ReloadDefine.SCRIPT.test(data.path)) {
            waitingScripts.set(data.uuid, data);
            recheck(data);
            if (waitingScripts.size > ReloadDefine_js_1.ReloadDefine.MAX_PENDING) {
                waitingScripts.delete(waitingScripts.keys().next().value ?? "");
            }
        }
        else if (error instanceof RangeError) {
            invalidate();
        }
        else if (failures.get(data.uuid) !== data.path) {
            failures.set(data.uuid, data.path);
            refresh(data.path);
        }
        else {
            recheck(data);
        }
        console.warn("[preview-reload]", error instanceof Error ? error.message : String(error));
    }
    /**
     * 独立发送已确认的普通资源
     */
    function releaseVerified() {
        clearTimeout(releaseTimer);
        releaseTimer = undefined;
        if (!disposed && verified.size) {
            publish([...verified.values()], false);
        }
        verified.clear();
    }
    /**
     * 核对导入结果，仅发布当前任务的新版本
     * @param {Job} job 本轮校验任务
     * @param {CompileCache} cache 当前批次的读取缓存
     * @returns {Promise<void>} 发布或跳过本次变更后完成，意外错误交由队列触发重建
     */
    async function verify(job, cache) {
        const { signal } = job.controller;
        try {
            job.result = await Imports_js_1.default.imported(root, job.data, signal, cache);
        }
        catch (error) {
            // 未进入预览图的普通 JS 不阻塞无关资源重建，已有脚本仍需等编译恢复
            const skipped = !signal.aborted
                && !previous.has(job.data.uuid)
                && await Script_js_1.default.unlisted(root, job.data, cache);
            if (signal.aborted) {
                return;
            }
            if (skipped) {
                cancelRecheck(job.data.uuid);
                deferred.set(job.data.uuid, job.data);
                if (deferred.size > ReloadDefine_js_1.ReloadDefine.MAX_PENDING) {
                    deferred.delete(deferred.keys().next().value ?? "");
                }
            }
            else {
                recover(job, error);
            }
        }
        if (disposed || signal.aborted) {
            return;
        }
        running.delete(job.data.uuid);
        if (!job.result) {
            return;
        }
        const { change, signature } = job.result;
        if (job.result.sourceStamp) {
            files.remember(change.path, job.result.sourceStamp);
        }
        failures.delete(change.uuid);
        waitingScripts.delete(change.uuid);
        cancelRecheck(change.uuid);
        if (previous.get(change.uuid) === signature
            && !(change.meta && change.script)) {
            return;
        }
        const baseline = job.result.baseline && !previous.has(change.uuid);
        previous.delete(change.uuid);
        previous.set(change.uuid, signature);
        if (previous.size > ReloadDefine_js_1.ReloadDefine.MAX_PENDING) {
            previous.delete(previous.keys().next().value ?? "");
        }
        if (baseline) {
            return;
        }
        if (!reset) {
            return publish([change], false);
        }
        // 重建期间仅暂存可单独校验的普通资源，不能确认脚本或整体版本
        if (!change.script
            && change.hash
            && !change.meta) {
            verified.set(change.uuid, change);
        }
        if (verified.size) {
            if (waitingScripts.size
                || failures.size
                || verified.size >= ReloadDefine_js_1.ReloadDefine.MAX_PENDING) {
                releaseVerified();
            }
            else if (!releaseTimer) {
                releaseTimer = setTimeout(releaseVerified, ReloadDefine_js_1.ReloadDefine.RELEASE_MS);
            }
        }
    }
    /**
     * 调度本批资源并在所有依赖就绪时提交重建
     */
    function flush() {
        if (disposed) {
            return;
        }
        timer = undefined;
        const wait = settleAt - Date.now();
        if (wait > 0) {
            timer = setTimeout(flush, wait);
            return;
        }
        deadline = 0;
        if (reset
            && (queries.busy
                || files.busy)) {
            return;
        }
        if (scan) {
            if (processing.size) {
                return;
            }
            scan = false;
            queries.query("scan", ["asset-db", "refresh-asset", "db://assets"], invalidate, () => {
                console.warn("[preview-reload] 未确认资源数据库刷新完成");
                scan = true;
                schedule(ReloadDefine_js_1.ReloadDefine.RECHECK_MS);
            });
            return;
        }
        // 编译只阻塞脚本与全量重建。新批次随时进入同一受限队列
        const compiling = compilingUntil > Date.now();
        const caches = limits.map((limit) => ({
            started: started,
            limit: limit,
        }));
        for (const [uuid, job] of pending) {
            const script = ReloadDefine_js_1.ReloadDefine.SCRIPT.test(job.data.path);
            if (script && compiling) {
                continue;
            }
            pending.delete(uuid);
            processing.add(job);
            verify(job, caches[Number(script)])
                .catch((error) => {
                console.warn("[preview-reload]", error instanceof Error ? error.message : String(error));
                invalidate();
            })
                .finally(() => {
                processing.delete(job);
                updateState();
                if (reset && !processing.size) {
                    resume();
                }
            });
        }
        if (compiling
            && (pending.size
                || reset)) {
            clearTimeout(compileTimer);
            compileTimer = setTimeout(resume, compilingUntil - Date.now());
            return;
        }
        if (!processing.size
            && reset
            && !indexing
            && !waitingScripts.size
            && !failures.size) {
            reset = false;
            previous.clear();
            clearTimeout(releaseTimer);
            releaseTimer = undefined;
            verified.clear();
            publish([], true);
            updateState();
        }
    }
    /**
     * 有待处理资源时恢复调度
     */
    function resume() {
        updateState();
        if (reset || pending.size) {
            schedule();
        }
    }
    /**
     * 将资源加入队列并取消同一标识的旧任务
     * @param {unknown} uuid 资源唯一标识
     * @param {BroadcastInfo} info 资源广播信息
     * @param {DiskEvent} fileChange 同路径的写入记录
     */
    function add(uuid, info, fileChange) {
        if (disposed) {
            return;
        }
        if (typeof info?.url !== "string" || typeof uuid !== "string") {
            return invalidate();
        }
        if (!info.url.startsWith("db://assets/") || info.isDirectory) {
            return;
        }
        if (uuid.includes("@")) {
            return changed(uuid.split("@")[0]);
        }
        const path = info.url.slice("db://".length);
        if (!ReloadDefine_js_1.ReloadDefine.UUID.test(uuid)
            || path.includes("\\")
            || path.split("/").includes("..")) {
            return invalidate();
        }
        if (/\.d\.ts$/i.test(path)) {
            return;
        }
        cancelRecheck(uuid);
        deferred.delete(uuid);
        waitingScripts.delete(uuid);
        if (verified.delete(uuid)) {
            previous.delete(uuid);
        }
        const file = fileChange || files.take(path);
        if (running.size >= ReloadDefine_js_1.ReloadDefine.MAX_PENDING && !running.has(uuid)) {
            return invalidate();
        }
        const meta = (file?.meta && !file.source) || running.get(uuid)?.data.meta;
        const existing = pending.get(uuid);
        if (existing?.data.path === path) {
            if (meta) {
                existing.data.meta = true;
            }
            return schedule();
        }
        const data = { uuid: uuid, path: path };
        if (meta) {
            data.meta = true;
        }
        running.get(uuid)?.controller.abort();
        const job = { data: data, controller: readController() };
        running.set(uuid, job);
        pending.set(uuid, job);
        updateState();
        schedule(meta || ReloadDefine_js_1.ReloadDefine.SCRIPT.test(path) ? ReloadDefine_js_1.ReloadDefine.SCRIPT_QUIET_MS : ReloadDefine_js_1.ReloadDefine.QUIET_MS);
    }
    /**
     * 补齐资源信息并处理新增和修改通知
     * @param {unknown} id 资源标识或资源广播
     * @param {unknown} data 独立传入的资源广播信息
     */
    function changed(id, data) {
        if (disposed) {
            return;
        }
        if ((typeof id !== "string" && !isInfo(id))
            || (data !== undefined && !isInfo(data))) {
            return invalidate();
        }
        const info = typeof id === "string" ? data : id;
        const uuid = typeof id === "string" ? id : id.uuid;
        if (!uuid) {
            return invalidate();
        }
        const accept = (value) => isInfo(value) ? add(uuid, value, queries.observed(value.url)) : invalidate();
        if (info?.url) {
            return accept(info);
        }
        queries.query(uuid, ["asset-db", "query-asset-info", uuid], accept, invalidate);
    }
    /**
     * 清除已删除资源的任务并请求重建
     * @param {unknown} id 资源标识或资源广播
     * @param {unknown} data 独立传入的资源广播信息
     */
    function deleted(id, data) {
        if (disposed) {
            return;
        }
        if ((typeof id !== "string" && !isInfo(id))
            || (data !== undefined && !isInfo(data))) {
            return invalidate();
        }
        const uuid = typeof id === "string" ? id : id.uuid;
        if (!uuid) {
            return invalidate();
        }
        failures.delete(uuid);
        cancelRecheck(uuid);
        previous.delete(uuid);
        deferred.delete(uuid);
        waitingScripts.delete(uuid);
        verified.delete(uuid);
        running.get(uuid)?.controller.abort();
        running.delete(uuid);
        pending.delete(uuid);
        invalidate();
    }
    /**
     * 在缺少广播时仅刷新指定资源
     * @param {string} file 文件路径
     * @param {DiskEvent} event 文件事件
     */
    function refresh(file, event) {
        const url = "db://" + file;
        /**
         * 清除同路径旧任务并提交当前资源信息
         * @param {unknown} info 编辑器返回的资源信息
         */
        function acceptInfo(info) {
            const current = isInfo(info) ? info : undefined;
            if (!info || current) {
                for (const [uuid, path] of failures) {
                    if (path === file && uuid !== current?.uuid) {
                        failures.delete(uuid);
                    }
                }
            }
            if (current) {
                add(current.uuid, current, event);
            }
            else {
                invalidate();
            }
        }
        // Creator 失焦时外部文件可能一直未导入。仅刷新缺失通知的单个资源
        queries.query("refresh:" + url, ["asset-db", "refresh-asset", url], () => {
            queries.query(url, ["asset-db", "query-asset-info", url], acceptInfo, invalidate);
        }, overflow, event);
    }
    /**
     * 注册广播并保留卸载所需的回调引用
     * @param {string} name 名称
     * @param {Listener} callback 事件回调
     */
    function listen(name, callback) {
        message.addBroadcastListener(name, callback);
        listeners.set(name, callback);
    }
    const queries = (0, Requests_js_1.requests)(message, resume, overflow);
    const files = (0, Files_js_1.watchFiles)(root, refresh, overflow, resume, updateState);
    /**
     * 取消待处理任务并释放当前监听
     */
    function stop() {
        disposed = true;
        clearTimeout(compileTimer);
        files.stop();
        queries.stop();
        clearTimeout(timer);
        clearTimeout(releaseTimer);
        for (const job of running.values()) {
            job.controller.abort();
        }
        running.clear();
        for (const uuid of rechecks.keys()) {
            cancelRecheck(uuid);
        }
        deferred.clear();
        waitingScripts.clear();
        verified.clear();
        pending.clear();
        for (const [name, callback] of listeners) {
            message.removeBroadcastListener(name, callback);
        }
        listeners.clear();
    }
    /**
     * 编译完成后重新检查延迟脚本并恢复资源队列
     */
    function compiled() {
        if (disposed) {
            return;
        }
        compilingUntil = 0;
        clearTimeout(compileTimer);
        if (deferred.size) {
            indexing++;
            Script_js_1.default.indexed(root, [...deferred.values()]).then((changes) => {
                for (const change of changes) {
                    if (deferred.get(change.uuid) === change) {
                        add(change.uuid, {
                            url: "db://" + change.path,
                        });
                    }
                }
            }, () => {
                // 编译索引写入中，保留记录等下一轮编译结束再查
            }).finally(() => {
                indexing--;
                if (!disposed) {
                    resume();
                }
            });
        }
        for (const { uuid, path } of [...waitingScripts.values()]) {
            add(uuid, {
                url: "db://" + path,
            });
        }
        clearTimeout(timer);
        timer = undefined;
        resume();
    }
    try {
        listen("asset-db:asset-change", changed);
        listen("asset-db:asset-add", changed);
        listen("asset-db:asset-delete", deleted);
        listen("scene:saved", () => {
            queries.query("current", ["scene", "query-current-scene"], (uuid) => changed(uuid), invalidate);
        });
        listen("programming:compile-start", () => {
            if (compilingUntil <= Date.now()) {
                compilingUntil = Date.now() + ReloadDefine_js_1.ReloadDefine.COMPILE_TIMEOUT_MS;
                clearTimeout(compileTimer);
                compileTimer = setTimeout(resume, ReloadDefine_js_1.ReloadDefine.COMPILE_TIMEOUT_MS);
                updateState();
            }
        });
        listen("programming:pack-build-end", compiled);
    }
    catch (error) {
        stop();
        throw error;
    }
    return stop;
}
