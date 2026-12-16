import { WebDefine } from "./WebDefine.js";
export default class Sync {
    /**
     * 验证每项变更，防止损坏的记录进入更新队列
     * @param {unknown} value 浏览器存储或编辑器返回的记录
     * @returns {value is PendingReload} 是否为有效的待验证记录
     */
    static isPending(value) {
        if (!Sync.isEnvelope(value)
            || ("incomplete" in value && typeof value.incomplete !== "boolean")) {
            return false;
        }
        return value.changes.every((item) => Sync.isChange(item, value.version));
    }
    // 单页只挂一个长轮询。应用和接收分离，新版本到达时使旧任务的提交条件失效
    /**
     * 串行应用变更并持续监听更新
     * @param {SyncOptions} options 同步会话参数
     * @returns {Connection} 同步连接的控制接口
     */
    static synchronize(options) {
        const { cursor, receive, apply, reload, warn, confirmed, dispose } = options;
        const pending = new Map();
        const deferred = new Map();
        let rebuild = false;
        let incomplete = false;
        let quietUntil = 0;
        let timerId;
        let probe = false;
        let state = "ready" /* ScriptState.READY */;
        let target = { ...cursor };
        let uncertain = false;
        let committed = cursor.version;
        let reset = false;
        let stopped = false;
        let busy = false;
        let request;
        let wake;
        let cancelUpdate;
        let failures = 0;
        /**
         * 等待重新连接或提前唤醒
         * @param {number} ms 等待时长，单位毫秒
         * @returns {Promise<void>} 重连等待结束或被提前唤醒时完成
         */
        function wait(ms) {
            return new Promise((resolve) => {
                const timer = setTimeout(finish, ms);
                /**
                 * 结束当前等待并唤醒调用方
                 */
                function finish() {
                    clearTimeout(timer);
                    wake = undefined;
                    resolve();
                }
                wake = finish;
            });
        }
        /**
         * 取消待处理任务并释放当前监听
         */
        function stop() {
            if (stopped) {
                return;
            }
            stopped = true;
            clearTimeout(timerId);
            deferred.clear();
            request?.abort();
            wake?.();
            cancelUpdate?.();
            pending.clear();
            dispose();
        }
        /**
         * 遇到无法局部更新的版本时请求整页刷新
         * @param {string} reason 刷新原因
         */
        function restart(reason) {
            if (!reset && state !== "ready" /* ScriptState.READY */) {
                rebuild = true;
                for (const item of pending.values()) {
                    deferred.set(item.uuid, item);
                }
                pending.clear();
                return;
            }
            const changes = [...deferred.values(), ...pending.values()];
            if (reload(reset || incomplete ? { ...target, incomplete: true } : target, reason, changes)) {
                return stop();
            }
            // 同一故障不能反复导航，仍须监听后续有效版本，下一次从完整页面恢复
            pending.clear();
            deferred.clear();
            rebuild = false;
            incomplete = false;
            reset = false;
            uncertain = true;
        }
        /**
         * 判断页面能否安全重建，失焦时只保留待刷新记录
         * @returns {boolean} 是否已满足刷新条件
         */
        function eligible() {
            return !stopped
                && !busy
                && !pending.size
                && (rebuild || deferred.size > 0)
                && state === "ready" /* ScriptState.READY */
                && options.isFocused();
        }
        /**
         * 复用唯一的轮询连接核对最新游标，避免慢响应覆盖新结果
         */
        function schedule() {
            clearTimeout(timerId);
            if (!eligible() || probe) {
                return;
            }
            timerId = setTimeout(() => {
                if (eligible()) {
                    probe = true;
                    request?.abort();
                    wake?.();
                }
            }, Math.max(0, quietUntil - performance.now()));
        }
        /**
         * 逐条提交仍有效的资源变更
         * @returns {Promise<void>} 队列清空、停止或转入刷新流程后完成，恢复回调抛错时拒绝
         */
        async function drain() {
            if (busy || stopped) {
                return;
            }
            busy = true;
            try {
                while (!stopped) {
                    if (reset) {
                        return restart("版本记录已失效");
                    }
                    const next = pending.values().next().value;
                    if (!next) {
                        if (!rebuild
                            && !deferred.size
                            && target.version !== committed) {
                            committed = target.version;
                            confirmed(target);
                        }
                        break;
                    }
                    // 只撤销同一资源的过期请求。无关资源的晚到通知不能使已成功的修改重放
                    let expired = false;
                    const current = () => !stopped
                        && !reset
                        && !expired
                        && pending.get(next.uuid) === next;
                    let applied;
                    for (let attempt = 0; attempt < WebDefine.UPDATE_ATTEMPTS && current(); attempt++) {
                        let timer;
                        try {
                            applied = await Promise.race([
                                apply(next, current),
                                new Promise((resolve, reject) => {
                                    if (stopped) {
                                        return resolve(false);
                                    }
                                    cancelUpdate = () => resolve(false);
                                    timer = setTimeout(() => {
                                        expired = true;
                                        reject(new Error("更新超时"));
                                    }, WebDefine.UPDATE_TIMEOUT_MS);
                                }),
                            ]);
                            break;
                        }
                        catch (error) {
                            if (stopped
                                || reset
                                || pending.get(next.uuid) !== next) {
                                break;
                            }
                            if (expired || attempt + 1 === WebDefine.UPDATE_ATTEMPTS) {
                                if (WebDefine.SCRIPT.test(next.path)) {
                                    deferred.set(next.uuid, next);
                                    pending.delete(next.uuid);
                                    break;
                                }
                                return restart(next.path + " " + (error instanceof Error ? error.message : String(error)));
                            }
                            clearTimeout(timer);
                            await new Promise((resolve) => {
                                cancelUpdate = resolve;
                                timer = setTimeout(resolve, WebDefine.UPDATE_BACKOFF_MS * (attempt + 1));
                            });
                        }
                        finally {
                            clearTimeout(timer);
                            cancelUpdate = undefined;
                        }
                    }
                    if (!current()) {
                        continue;
                    }
                    if (!applied && WebDefine.SCRIPT.test(next.path)) {
                        deferred.set(next.uuid, next);
                    }
                    else if (!applied) {
                        return restart(next.path + " 需要重新初始化");
                    }
                    pending.delete(next.uuid);
                }
            }
            catch (error) {
                if (!stopped) {
                    restart(error instanceof Error ? error.message : String(error));
                }
            }
            finally {
                busy = false;
                schedule();
            }
        }
        /**
         * 校验版本连续性并合并待应用的变更
         * @param {unknown} result 最新变更批次
         */
        function accept(result) {
            if (!Sync.isEnvelope(result)
                || !("reset" in result)
                || typeof result.reset !== "boolean") {
                throw new Error("版本响应格式异常");
            }
            const { epoch, version } = result;
            const status = "scriptState" in result ? result.scriptState : "ready" /* ScriptState.READY */;
            if (status !== "ready" /* ScriptState.READY */
                && status !== "busy" /* ScriptState.BUSY */
                && status !== "failed" /* ScriptState.FAILED */) {
                throw new Error("编译状态异常");
            }
            state = status;
            if (result.reset
                && epoch === target.epoch
                && version > target.version
                && (!options.isFocused() || state !== "ready" /* ScriptState.READY */)) {
                rebuild = true;
            }
            if (rebuild
                && epoch === target.epoch
                && version >= target.version) {
                if (version > target.version) {
                    quietUntil = performance.now() + WebDefine.SCRIPT_QUIET_MS;
                }
                pending.clear();
                if (result.reset) {
                    incomplete = true;
                    deferred.clear();
                }
                else if (Sync.isPending(result)) {
                    // 整页重建前保留音频标识及最新摘要，不再向不完整的场景应用补丁
                    for (const item of result.changes) {
                        if (item.version <= target.version) {
                            continue;
                        }
                        if (deferred.size >= WebDefine.MAX_PENDING && !deferred.has(item.uuid)) {
                            incomplete = true;
                            deferred.delete(deferred.keys().next().value ?? "");
                        }
                        deferred.set(item.uuid, item);
                    }
                }
                target = { epoch: epoch, version: version };
                return;
            }
            if (result.reset
                || epoch !== target.epoch
                || version < target.version) {
                reset = true;
            }
            if (!reset && version === target.version) {
                return;
            }
            if (uncertain) {
                reset = true;
            }
            const changes = Sync.isPending(result) ? result.changes : [];
            if (!changes.some((c) => c.version === version)) {
                reset = true;
            }
            for (const change of changes) {
                if (reset
                    || change.version <= target.version
                    || change.version > version) {
                    reset = true;
                    break;
                }
                const previous = pending.get(change.uuid) ?? deferred.get(change.uuid);
                if (!previous && pending.size + deferred.size >= WebDefine.MAX_PENDING) {
                    rebuild = true;
                    incomplete = true;
                    pending.clear();
                    deferred.clear();
                    break;
                }
                if (WebDefine.SCRIPT.test(change.path)) {
                    quietUntil = performance.now() + WebDefine.SCRIPT_QUIET_MS;
                }
                deferred.delete(change.uuid);
                // 同一资源尚未提交的元数据变化不能被普通保存覆盖
                pending.set(change.uuid, previous?.meta ? { ...change, meta: true } : change);
            }
            target = { epoch: epoch, version: version };
            void drain();
        }
        /**
         * 保持单个长轮询并在连接失败时退避
         * @returns {Promise<void>} 会话停止后完成，网络失败时退避重试，异常处理回调抛错时拒绝
         */
        async function listen() {
            while (!stopped) {
                const controller = (request = new AbortController());
                const timeout = setTimeout(() => controller.abort(), WebDefine.POLL_TIMEOUT_MS);
                try {
                    const checking = probe;
                    const before = target;
                    const subscribe = deferred.size > 0
                        || rebuild
                        || state !== "ready" /* ScriptState.READY */;
                    const known = subscribe ? state : undefined;
                    const result = await receive(target, controller.signal, !checking, known);
                    if (controller.signal.aborted) {
                        continue;
                    }
                    if (stopped) {
                        return;
                    }
                    if (result === null) {
                        stop();
                        reload(target, "扩展已卸载，恢复原生预览", [], true);
                        return;
                    }
                    accept(result);
                    failures = 0;
                    probe = false;
                    if (checking
                        && target.version === before.version
                        && eligible()
                        && performance.now() >= quietUntil) {
                        const first = deferred.values().next().value;
                        restart(first ? first.path + " 需要重新初始化" : "版本记录已失效");
                    }
                    schedule();
                }
                catch (error) {
                    if (stopped) {
                        return;
                    }
                    if (controller.signal.aborted) {
                        continue;
                    }
                    if (failures++ === 0) {
                        warn(error instanceof Error ? error.message : String(error));
                    }
                    const exponent = Math.min(WebDefine.MAX_EXPONENT, failures - 1);
                    await wait(Math.min(WebDefine.MAX_BACKOFF_MS, WebDefine.BACKOFF_MS * 2 ** exponent));
                }
                finally {
                    clearTimeout(timeout);
                    request = undefined;
                }
            }
        }
        void listen();
        return {
            stop: stop,
            /**
             * 中止旧请求并从当前游标恢复
             */
            reconnect() {
                probe = eligible() && performance.now() >= quietUntil;
                schedule();
                request?.abort();
                wake?.();
            },
        };
    }
    // sessionStorage 不可用时在同标签页的 history.state 中保留防循环标记
    /**
     * 记录当前版本的刷新标识以避免循环
     * @param {string} key 索引键
     * @param {Cursor} target 更新目标
     * @param {Storage | undefined} storage 页面会话存储
     * @param {History} history 浏览器历史记录
     * @returns {boolean} 记录当前版本的刷新标识以避免循环
     */
    static markReload(key, target, storage, history) {
        const tag = target.epoch + "/" + target.version;
        try {
            if (storage?.getItem(key) === tag) {
                return false;
            }
            if (storage) {
                storage.setItem(key, tag);
                return true;
            }
        }
        catch {
            /* 浏览器可能禁止持久化 */
        }
        try {
            const state = history.state;
            if (state?.[key] === tag
                || (state
                    && Object.getPrototypeOf(state) !== Object.prototype)) {
                return false;
            }
            history.replaceState({
                ...state,
                [key]: tag,
            }, "");
            return true;
        }
        catch {
            return false;
        }
    }
    /**
     * 检查单条记录及其所属批次的版本上限
     * @param {unknown} item 待检查的变更
     * @param {number} version 批次版本
     * @returns {boolean} 标识、路径、版本和可选字段是否有效
     */
    static isChange(item, version) {
        return typeof item === "object"
            && item !== null
            && "uuid" in item
            && typeof item.uuid === "string"
            && !!item.uuid
            && "path" in item
            && typeof item.path === "string"
            && !!item.path
            && "version" in item
            && typeof item.version === "number"
            && Number.isSafeInteger(item.version)
            && item.version >= 0
            && item.version <= version
            && (!("meta" in item) || typeof item.meta === "boolean")
            && ["hash", "script", "format", "facade"].every((key) => !(key in item) || typeof Reflect.get(item, key) === "string");
    }
    /**
     * 检查来自网络或本地存储的版本和变更列表
     * @param {unknown} value 待核对的数据
     * @returns {value is Cursor & { changes: unknown[] }} 是否包含有效游标和列表
     */
    static isEnvelope(value) {
        return typeof value === "object"
            && value !== null
            && "epoch" in value
            && typeof value.epoch === "string"
            && "version" in value
            && typeof value.version === "number"
            && Number.isSafeInteger(value.version)
            && value.version >= 0
            && "changes" in value
            && Array.isArray(value.changes);
    }
}
