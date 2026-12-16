import { WebDefine } from "./WebDefine.js";
import Sync from "./Sync.js";
import PatchAssets from "./PatchAssets.js";
import Patch from "./Patch.js";
import Audio from "./Audio.js";
const query = new URL(import.meta.url).searchParams;
const cursor = { epoch: query.get("epoch") ?? "", version: Number(query.get("since")) };
const key = "preview-reload:" + location.pathname;
/**
 * 在独立预览页提示刷新原因或恢复失败
 * @param {string} message 诊断信息
 */
function report(message) {
    console.warn("[preview-reload]", message);
}
class Preview {
    /**
     * 读取当前标签页缓存，隐私模式下允许降级
     */
    constructor() {
        // 当前连接是否已释放
        this._isStopped = false;
        // 等待校正时长的音频标识
        this._audioChanges = new Set();
        // 区分页面恢复前后的启动任务
        this._generation = 0;
        // 复用同一个监听函数以便释放
        this._resume = this.resume.bind(this);
        try {
            this._storage = window.sessionStorage;
        }
        catch {
            // 浏览器禁止存储时，刷新标识由 history.state 保存
            this._storage = undefined;
        }
    }
    /**
     * 建立新页面会话并注册恢复监听
     */
    connect() {
        this._isStopped = false;
        const ticket = ++this._generation;
        let pending = null;
        let original = null;
        this._audioChanges.clear();
        try {
            original = this._storage?.getItem(key + ":pending") ?? null;
            if (original !== null) {
                const record = JSON.parse(original);
                if (!Sync.isPending(record)) {
                    throw new Error("刷新记录格式错误");
                }
                pending = record;
            }
            for (const item of pending?.changes || []) {
                if (WebDefine.AUDIO.test(item.path)) {
                    this._audioChanges.add(item.uuid);
                }
            }
        }
        catch {
            report("无法读取刷新记录");
            try {
                if (original !== null && this._storage?.getItem(key + ":pending") === original) {
                    this._storage.removeItem(key + ":pending");
                }
            }
            catch {
                report("浏览器未提供可写的会话存储");
            }
        }
        const alive = () => ticket === this._generation && !this._isStopped;
        this._ready = this.engine(alive, pending?.incomplete === true).catch((error) => {
            report(String(error));
            return undefined;
        });
        // 正常启动不加网络请求。只有尚未创建场景的慢启动才检测 Creator 首轮编译的空映射
        this._startup = new AbortController();
        const { signal } = this._startup;
        /**
         * 复查首轮编译，避免场景已就绪或会话结束后重新导航
         * @returns {Promise<void>} 检查或恢复结束后完成，检查失败时提示原因
         */
        const recoverStartup = async () => {
            try {
                if (signal.aborted || window.cc?.director?.getScene()) {
                    return;
                }
                const { default: Startup } = await import("./Startup.js");
                await Startup.recoverStartup(window, signal, () => {
                    if (!Sync.markReload(key + ":startup", cursor, this._storage, history)) {
                        return;
                    }
                    report("Creator 首轮编译已补齐缺失的脚本映射，重新加载预览");
                    this._connection?.stop();
                    location.reload();
                });
            }
            catch (error) {
                if (!signal.aborted) {
                    report(error instanceof Error ? error.message : String(error));
                }
            }
        };
        this._startupTimer = setTimeout(recoverStartup, WebDefine.RESTORE_MS);
        this._ready.then((cc) => {
            if (cc && !signal.aborted) {
                clearTimeout(this._startupTimer);
            }
        });
        let checking = false;
        /**
         * 串行确认刷新记录，核验时有新保存则继续复查
         * @returns {Promise<void>} 本轮核验或跳过时完成，失败时保留记录并提示
         */
        const confirm = async () => {
            if (checking
                || !pending
                || !original
                || signal.aborted) {
                return;
            }
            checking = true;
            const version = cursor.version;
            try {
                if (await this.checkReload(pending, original, signal)) {
                    pending = null;
                }
            }
            catch (error) {
                if (!signal.aborted && version === cursor.version) {
                    report("刷新后未能确认最新内容 " + (error instanceof Error ? error.message : String(error)));
                }
            }
            finally {
                checking = false;
                if (cursor.version !== version) {
                    void confirm();
                }
            }
        };
        void confirm();
        this._connection = Sync.synchronize({
            cursor: cursor,
            isFocused: () => !document.hidden && document.hasFocus(),
            receive: this.receive.bind(this),
            apply: this.apply.bind(this),
            reload: this.reload.bind(this),
            warn: report,
            dispose: this.dispose.bind(this),
            /**
             * 记录已完成的版本游标
             * @param {Cursor} target 更新目标
             */
            confirmed(target) {
                Object.assign(cursor, target);
                void confirm();
            },
        });
        window.addEventListener("online", this._resume);
        window.addEventListener("focus", this._resume);
        document.addEventListener("visibilitychange", this._resume);
    }
    /**
     * 页面隐藏时释放连接和引擎钩子
     */
    stop() {
        this._connection?.stop();
    }
    /**
     * 从编辑器获取指定游标之后的更新
     * @param {Cursor} cursor 已确认的版本游标
     * @param {AbortSignal} signal 取消信号
     * @param {boolean} wait 是否等待新版本
     * @param {ScriptState} state 等待刷新的页面已知的编译状态
     * @returns {Promise<unknown>} 响应就绪后返回更新批次，卸载时为空，连接异常时拒绝
     */
    async receive(cursor, signal, wait = true, state) {
        const { epoch, version } = cursor;
        const url = new URL("/preview-reload/changes", location.href);
        url.searchParams.set("epoch", epoch);
        url.searchParams.set("since", String(version));
        if (state) {
            url.searchParams.set("scriptState", state);
        }
        if (!wait) {
            url.searchParams.set("wait", "0");
        }
        const response = await fetch(url, {
            cache: "no-store",
            signal: signal,
            redirect: "error",
        });
        if (response.status === 410) {
            return null;
        }
        if (!response.ok) {
            throw new Error("编辑器连接中断 " + response.status);
        }
        return response.json();
    }
    /**
     * 等待当前页面的引擎和首个场景就绪
     * @param {Valid} alive 当前连接是否仍有效
     * @param {boolean} incomplete 是否缺失刷新前的变更记录
     * @returns {Promise<Engine | undefined>} 场景就绪后返回引擎，会话失效或超时时为空
     */
    async engine(alive, incomplete) {
        let cc;
        for (let i = 0; alive() && i < WebDefine.ENGINE_ATTEMPTS; i++) {
            if (!cc
                && window.System?.import
                && window.cc?.director
                && window.cc?.Prefab) {
                cc = await window.System.import("cc");
                if (!alive()) {
                    return;
                }
                this._restoreDuration = Audio.observeDuration(cc, this._audioChanges, incomplete);
                this._cleanup = PatchAssets.prepare(cc);
            }
            if (cc?.director.getScene()) {
                window[Symbol.for("preview-reload.restore")]?.();
                return cc;
            }
            const delay = i < WebDefine.FAST_ATTEMPTS ? WebDefine.FAST_MS : WebDefine.SLOW_MS;
            await new Promise((resolve) => setTimeout(resolve, delay));
        }
    }
    /**
     * 按资源类型选择局部更新方式
     * @param {Change} change 本次资源变更
     * @param {Valid} current 任务是否仍为最新
     * @returns {Promise<boolean>} 完成后返回是否已热加载，读取或应用失败时拒绝
     */
    async apply(change, current) {
        const cc = await this._ready;
        if (!cc
            || !current()
            || change.meta) {
            return false;
        }
        if (/\.(scene|prefab)$/i.test(change.path)) {
            return Patch.patch(cc, change, current);
        }
        if (WebDefine.SCRIPT.test(change.path)) {
            const { default: Script } = await import("./Script.js");
            return Script.updateScript(change, current);
        }
        const { default: Media } = await import("./Media.js");
        return Media.media(cc, change, current);
    }
    /**
     * 保留待验证记录并请求整页刷新
     * @param {ReloadTarget} target 更新目标
     * @param {string} reason 刷新原因
     * @param {Change[]} changes 资源变更集合
     * @param {boolean} uninstall 是否因扩展卸载触发
     * @returns {boolean} 保留待验证记录并请求整页刷新
     */
    reload(target, reason, changes, uninstall = false) {
        if (!Sync.markReload(uninstall ? key + ":unload" : key, target, this._storage, history)) {
            report("同一版本已尝试刷新，请检查 Creator 导入及编译错误 " + reason);
            return false;
        }
        try {
            if (uninstall) {
                this._storage?.removeItem(key + ":pending");
            }
            else {
                this._storage?.setItem(key + ":pending", JSON.stringify({
                    ...target,
                    changes: changes,
                }));
            }
        }
        catch {
            report("浏览器未提供可写的会话存储");
        }
        report("自动刷新 " + reason);
        location.reload();
        return true;
    }
    /**
     * 解除本会话的监听和钩子
     */
    dispose() {
        this._isStopped = true;
        clearTimeout(this._startupTimer);
        this._startup?.abort();
        window[Symbol.for("preview-reload.restore")]?.();
        this._cleanup?.();
        this._restoreDuration?.();
        window.removeEventListener("online", this._resume);
        window.removeEventListener("focus", this._resume);
        document.removeEventListener("visibilitychange", this._resume);
    }
    /**
     * 页面可见时恢复连接
     */
    resume() {
        if (!document.hidden) {
            this._connection?.reconnect();
        }
    }
    /**
     * 验证上次刷新时保存的游标，只移除当前会话读取的那条记录
     * @param {PendingReload} pending 待验证的刷新记录
     * @param {string} original 存储中的原始内容
     * @param {AbortSignal} signal 当前页面会话的取消信号
     * @returns {Promise<boolean>} 核验后返回是否可移除刷新记录，版本不一致或读取失败时拒绝
     */
    async checkReload(pending, original, signal) {
        const sessionReady = this._ready;
        const { default: Verify } = await import("./Verify.js");
        const cc = await sessionReady;
        if (signal.aborted) {
            return false;
        }
        if (pending.epoch === cursor.epoch && pending.version < cursor.version) {
            const latest = await this.receive(pending, signal, false);
            pending = Verify.merge(pending, latest, cursor.version);
            if (pending.version > cursor.version) {
                return false;
            }
        }
        const version = cursor.version;
        await Verify.verify(cc, cursor, pending);
        if (signal.aborted || version !== cursor.version) {
            return false;
        }
        if (this._storage?.getItem(key + ":pending") === original) {
            this._storage.removeItem(key + ":pending");
        }
        return true;
    }
}
const preview = new Preview();
window.addEventListener("pagehide", () => preview.stop());
window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
        preview.connect();
    }
});
preview.connect();
