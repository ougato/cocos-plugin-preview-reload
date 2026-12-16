"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requests = requests;
const ReloadDefine_js_1 = require("./ReloadDefine.js");
// 每个资源至多一个在途请求和一个尾请求。突发导入排队，不能因并发满而跳过刷新
/**
 * 创建有并发限制的资源查询队列
 * @param {MessageBus} message 编辑器消息接口
 * @param {() => void} settled 队列清空时的回调
 * @param {() => void} overflow 队列溢出时的回调
 * @returns {Queries} 查询与取消接口
 */
function requests(message, settled, overflow) {
    const waiting = new Map();
    const active = new Map();
    const tails = new Set();
    let stopped = false;
    /**
     * 启动查询并设置超时处理
     * @param {string} key 索引键
     * @param {AssetQuery} run 待执行的查询
     */
    function start(key, run) {
        const task = { event: run.event };
        active.set(key, task);
        /**
         * 释放请求名额，仅在没有后续查询时提交当前结果
         * @param {() => void} callback 成功或失败时执行的回调
         */
        function finish(callback) {
            const observed = tails.delete(task);
            if (!observed && active.get(key) !== task) {
                return;
            }
            clearTimeout(task.timer);
            if (!observed) {
                active.delete(key);
                if (task.next) {
                    waiting.set(key, task.next);
                }
                else {
                    try {
                        callback();
                    }
                    catch (error) {
                        console.warn("[preview-reload] 资源查询回调失败", error);
                        overflow();
                    }
                }
            }
            pump();
            if (!active.size
                && !tails.size
                && !waiting.size) {
                settled();
            }
        }
        task.timer = setTimeout(() => finish(run.failed), run.timeout);
        Promise.resolve()
            .then(() => !stopped && message.request(...run.args))
            .then((value) => finish(() => run.done(value)), () => finish(run.failed));
    }
    /**
     * 按空闲名额启动等待的查询
     */
    function pump() {
        while (!stopped
            && waiting.size
            && active.size + tails.size < ReloadDefine_js_1.ReloadDefine.MAX_ACTIVE) {
            const next = waiting.entries().next();
            if (next.done) {
                return;
            }
            const [key, run] = next.value;
            waiting.delete(key);
            start(key, run);
        }
    }
    // Creator 完成导入后先广播，refresh-asset 的 Promise 可能再等 500ms
    // 提前释放同路径的队列，保留真实并发计数。旧请求返回时不再重复查资源
    /**
     * 收到广播后提前释放同路径刷新队列
     * @param {string} url 资源地址
     * @returns {DiskEvent | undefined} 同路径刷新关联的文件事件
     */
    function observed(url) {
        const key = "refresh:" + url;
        const task = active.get(key);
        if (!task) {
            return;
        }
        active.delete(key);
        tails.add(task);
        if (task.next) {
            waiting.set(key, task.next);
        }
        pump();
        return task.event;
    }
    /**
     * 合并同一资源的在途请求和尾请求
     * @param {string} key 索引键
     * @param {string[]} args 调用参数
     * @param {(value: unknown) => void} done 完成回调
     * @param {() => void} failed 失败回调
     * @param {DiskEvent} event 文件事件
     */
    function query(key, args, done, failed, event) {
        if (stopped) {
            return;
        }
        const refresh = args[1] === "refresh-asset";
        const task = {
            args: args,
            done: done,
            failed: failed,
            event: event,
            timeout: refresh ? ReloadDefine_js_1.ReloadDefine.REFRESH_TIMEOUT_MS : ReloadDefine_js_1.ReloadDefine.QUERY_TIMEOUT_MS,
        };
        const current = active.get(key);
        if (current) {
            if (refresh) {
                current.next = task;
            }
            return;
        }
        if (waiting.size >= ReloadDefine_js_1.ReloadDefine.MAX_WAITING && !waiting.has(key)) {
            return overflow();
        }
        waiting.set(key, task);
        pump();
    }
    /**
     * 取消待处理任务并释放当前监听
     */
    function stop() {
        stopped = true;
        for (const task of active.values()) {
            clearTimeout(task.timer);
        }
        for (const task of tails) {
            clearTimeout(task.timer);
        }
        tails.clear();
        active.clear();
        waiting.clear();
    }
    return {
        query: query,
        observed: observed,
        stop: stop,
        /**
         * 判断是否仍有待处理的操作
         * @returns {boolean} 是否仍有待处理的操作
         */
        get busy() {
            return active.size > 0
                || tails.size > 0
                || waiting.size > 0;
        },
    };
}
