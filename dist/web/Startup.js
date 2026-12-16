import { WebDefine } from "./WebDefine.js";
import PatchAssets from "./PatchAssets.js";
export default class Startup {
    // 3.8.7 全新项目首次导入可能先提供只有两个引擎入口的 import map，随后才写入业务脚本
    /**
     * 仅在首次编译映射补齐后尝试恢复预览
     * @param {Window} host 浏览器窗口
     * @param {AbortSignal} signal 取消信号
     * @param {Action} recover 预览恢复方法
     * @returns {Promise<void>} 映射检查结束或取消后完成，最后一次查询仍异常时拒绝
     */
    static async recoverStartup(host, signal, recover) {
        const system = host.System;
        if (!system?.resolve || !system.has) {
            return;
        }
        const id = "cce:/internal/x/prerequisite-imports";
        const specifier = "__unresolved_0";
        const missing = () => !signal.aborted && !host.cc?.director?.getScene();
        for (let i = 0; i < WebDefine.START_ATTEMPTS && missing(); i++) {
            if (i) {
                const backoff = WebDefine.START_BACKOFF_MS * 2 ** (i - 1);
                await Startup.delay(Math.min(WebDefine.MAX_START_BACKOFF_MS, backoff), signal);
            }
            if (!missing()) {
                return;
            }
            try {
                const entry = await system.resolve(id);
                if (!system.has(entry)) {
                    continue;
                }
                try {
                    await system.resolve(specifier, entry);
                    return;
                }
                catch (error) {
                    if (!(error instanceof Error ? error.message : String(error))?.includes(specifier)) {
                        return;
                    }
                }
                const url = new URL("/scripting/x/import-map.json", host.location.href);
                const response = await host.fetch(url, {
                    cache: "no-store",
                    redirect: "error",
                    signal: AbortSignal.any([signal, AbortSignal.timeout(WebDefine.START_TIMEOUT_MS)]),
                });
                if (!response.ok) {
                    continue;
                }
                const map = await response.json();
                if (!PatchAssets.isRecord(map)
                    || !PatchAssets.isRecord(map.imports)
                    || !PatchAssets.isRecord(map.scopes)) {
                    continue;
                }
                const path = map.imports[id];
                if (typeof path !== "string") {
                    continue;
                }
                const scope = map.scopes[path];
                const target = PatchAssets.isRecord(scope) ? scope[specifier] : undefined;
                if (typeof target !== "string"
                    || !target
                    || new URL(path, url).href !== entry
                    || new URL(target, url).origin !== url.origin) {
                    continue;
                }
                if (missing()) {
                    recover();
                }
                return;
            }
            catch (error) {
                if (signal.aborted) {
                    return;
                }
                if (i === WebDefine.START_ATTEMPTS - 1) {
                    throw error;
                }
            }
        }
    }
    /**
     * 等待下一次检查或会话取消
     * @param {number} ms 等待时长，单位毫秒
     * @param {AbortSignal} signal 取消信号
     * @returns {Promise<void>} 计时结束或收到取消信号时完成
     */
    static delay(ms, signal) {
        return new Promise((resolve) => {
            const timer = setTimeout(done, ms);
            signal.addEventListener("abort", done, {
                once: true,
            });
            /**
             * 清除计时器并结束本次等待
             */
            function done() {
                clearTimeout(timer);
                signal.removeEventListener("abort", done);
                resolve();
            }
        });
    }
}
