import { WebDefine } from "./WebDefine.js";
import PatchAssets from "./PatchAssets.js";
import Sync from "./Sync.js";
export default class Verify {
    /**
     * 保留导航期间未被再次保存的资源，同一标识只验证最新版本
     * @param {PendingReload} pending 上一页面请求刷新的记录
     * @param {unknown} latest 重载期间新增的变更
     * @param {number} version 新页面已经确认的版本
     * @returns {PendingReload} 合并后的待核验内容
     */
    static merge(pending, latest, version) {
        if (!Sync.isPending(latest)
            || !("reset" in latest)
            || latest.reset !== false
            || latest.epoch !== pending.epoch
            || latest.version < version
            || !latest.changes.some((item) => item.version === latest.version)) {
            throw new Error("刷新期间的变更记录不完整");
        }
        const changes = new Map();
        for (const item of [...pending.changes, ...latest.changes]) {
            if (item.version >= (changes.get(item.uuid)?.version ?? 0)) {
                changes.set(item.uuid, item);
            }
        }
        return { epoch: latest.epoch, version: latest.version, changes: [...changes.values()] };
    }
    /**
     * 确认刷新后的脚本和资源版本
     * @param {Engine | undefined} cc 预览引擎
     * @param {Cursor} cursor 已确认的版本游标
     * @param {PendingReload} pending 待验证的刷新记录
     * @returns {Promise<void>} 全部摘要匹配后完成，场景未就绪或版本校验失败时拒绝
     */
    static async verify(cc, cursor, pending) {
        if (!cc) {
            throw new Error("预览场景没有启动");
        }
        const engine = cc;
        if (pending.epoch !== cursor.epoch) {
            return;
        }
        if (pending.version !== cursor.version) {
            throw new Error("页面模板版本落后，等待同步");
        }
        const queue = pending.changes.filter((change) => !!change.hash);
        /**
         * 并发核验刷新后的脚本和资源内容
         * @returns {Promise<void>} 队列耗尽后完成，读取失败或摘要不匹配时拒绝
         */
        async function check() {
            while (queue.length) {
                const change = queue.pop();
                if (!change) {
                    break;
                }
                const { hash, uuid, path, script } = change;
                if (script) {
                    if (!WebDefine.CHUNK.test(script)) {
                        throw new Error("无效脚本地址");
                    }
                    const response = await fetch(script, {
                        cache: "no-store",
                        redirect: "error",
                        signal: AbortSignal.timeout(WebDefine.SCRIPT_TIMEOUT_MS),
                    });
                    if (!response.ok) {
                        throw new Error("脚本未就绪");
                    }
                    const bytes = await response.arrayBuffer();
                    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
                    if (Array.from(digest, (n) => n.toString(16).padStart(2, "0")).join("") !== hash) {
                        throw new Error("脚本版本不一致");
                    }
                }
                else {
                    const ext = path.match(/\.(png|jpe?g|webp|bmp)$/i)?.[0];
                    await PatchAssets.readImport(engine, uuid, hash, ext);
                }
            }
        }
        await Promise.all(Array.from({
            length: Math.min(queue.length, WebDefine.VERIFY_CONCURRENCY),
        }, check));
    }
}
