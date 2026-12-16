"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.watchFiles = watchFiles;
const fs = require("fs");
const path = require("path");
const ReloadDefine_js_1 = require("./ReloadDefine.js");
// 只补偿丢失广播的文件。正常导入会消费对应记录，不扫描 assets 或 library
/**
 * 监听文件写入以补偿缺失的资源广播
 * @param {string} root 工程根目录
 * @param {(file: string, event: DiskEvent) => void} fallback 缺失广播时的补偿方法
 * @param {() => void} invalidate 标记基线失效的方法
 * @param {() => void} settled 队列清空时的回调
 * @param {() => void} onScript 脚本落盘时阻止预览提前刷新
 * @returns {FileWatch} 文件监听控制接口
 */
function watchFiles(root, fallback, invalidate, settled, onScript) {
    const started = Date.now();
    const changes = new Map();
    const recent = new Map();
    let watcher;
    let retry;
    let stopped = false;
    /**
     * 取出文件变更并取消对应等待
     * @param {string} file 文件路径
     * @returns {DiskEvent | undefined} 已取消等待的变更记录
     */
    function take(file) {
        const change = changes.get(file);
        if (!change) {
            return;
        }
        clearTimeout(change.timer);
        changes.delete(file);
        return change;
    }
    /**
     * 延迟采样文件，异常时释放当前记录并通知队列重建
     * @param {string} file 资源路径
     * @param {DiskEvent} change 仍待确认的文件事件
     * @param {number} delay 采样延迟，单位毫秒
     * @param {string} prior 上次采样的文件状态
     */
    function scheduleSample(file, change, delay, prior) {
        change.timer = setTimeout(() => {
            confirm(file, change, prior).catch((error) => {
                if (stopped) {
                    return;
                }
                if (changes.get(file) === change) {
                    take(file);
                }
                console.warn("[preview-reload] 文件采样失败", error);
                invalidate();
            });
        }, delay);
    }
    // 外部工具可能分块写入或用临时文件替换。两次确认文件稳定才请求单资源导入
    /**
     * 两次确认大小与修改时间后再请求导入
     * @param {string} file 文件路径
     * @param {DiskEvent} change 本次资源变更
     * @param {string} prior 上次采样的文件状态
     * @returns {Promise<void>} 采样完成或任务过期时结束，补偿回调异常时拒绝
     */
    async function confirm(file, change, prior) {
        if (changes.get(file) !== change) {
            return;
        }
        const target = path.join(root, file + (change.source ? "" : ".meta"));
        const stat = await fs.promises.stat(target).catch(() => null);
        if (changes.get(file) !== change) {
            return;
        }
        // Windows 复制覆盖可以保留旧时间。已核对的源文件回退时不能当作仅读取
        const previous = change.source && recent.get(file);
        if (stat
            && (!previous
                || (previous.size === stat.size
                    && previous.mtimeMs === stat.mtimeMs))
            && !change.renamed
            && !(change.meta && change.source)
            && Math.max(stat.mtimeMs, stat.ctimeMs, stat.birthtimeMs) < started
            && stat.atimeMs >= started) {
            take(file);
            if (!changes.size) {
                settled();
            }
            return;
        }
        const state = stat ? stat.size + ":" + stat.mtimeMs : "missing";
        if (state !== prior) {
            scheduleSample(file, change, ReloadDefine_js_1.ReloadDefine.VERIFY_MS, state);
        }
        else {
            take(file);
            fallback(file, change);
        }
    }
    /**
     * 合并同一资源的源文件和元数据通知
     * @param {string} event 文件事件
     * @param {string | null} filename 相对文件名
     */
    function fileEvent(event, filename) {
        if (stopped) {
            return;
        }
        if (!filename) {
            return invalidate();
        }
        const relative = filename.replace(/\\/g, "/");
        if (relative.split("/").some((part) => !part || part.startsWith("."))) {
            return;
        }
        const file = "assets/" + relative.replace(/\.meta$/i, "");
        if (!path.extname(file) || /(?:\.tmp|\.bak|~|\.swp|\.d\.ts)$/i.test(file)) {
            return;
        }
        const change = { ...take(file) };
        if (event === "rename") {
            change.renamed = true;
        }
        if (changes.size >= ReloadDefine_js_1.ReloadDefine.MAX_FILES) {
            invalidate();
            return;
        }
        if (/\.meta$/i.test(relative)) {
            change.meta = true;
        }
        else {
            change.source = true;
        }
        const early = change.source
            && !change.meta
            && !change.renamed
            && ReloadDefine_js_1.ReloadDefine.IN_PLACE.test(file);
        scheduleSample(file, change, early ? ReloadDefine_js_1.ReloadDefine.FIRST_SAMPLE_MS : ReloadDefine_js_1.ReloadDefine.FALLBACK_MS);
        changes.set(file, change);
        if (ReloadDefine_js_1.ReloadDefine.SCRIPT.test(file)) {
            onScript?.();
        }
    }
    /**
     * 启动文件监听并在中断时重新连接
     */
    function start() {
        if (stopped) {
            return;
        }
        try {
            watcher = fs.watch(path.join(root, "assets"), {
                recursive: true,
            }, fileEvent);
            watcher.once("error", () => {
                watcher?.close();
                if (stopped) {
                    return;
                }
                invalidate();
                retry = setTimeout(start, ReloadDefine_js_1.ReloadDefine.WATCH_RETRY_MS);
            });
        }
        catch (error) {
            console.warn("[preview-reload] 文件补偿监听不可用，继续监听 Creator 资源事件", error instanceof Error ? error.message : String(error));
        }
    }
    start();
    return {
        take: take,
        /**
         * 记录已确认的源文件状态
         * @param {string} file 文件路径
         * @param {Stamp} stamp 校验后的文件状态
         */
        remember(file, stamp) {
            recent.delete(file);
            recent.set(file, stamp);
            if (recent.size > ReloadDefine_js_1.ReloadDefine.MAX_FILES) {
                recent.delete(recent.keys().next().value ?? "");
            }
        },
        /**
         * 判断是否仍有待处理的操作
         * @returns {boolean} 是否仍有待处理的操作
         */
        get busy() {
            return changes.size > 0;
        },
        /**
         * 取消待处理任务并释放当前监听
         */
        stop() {
            stopped = true;
            recent.clear();
            watcher?.close();
            clearTimeout(retry);
            for (const file of changes.keys()) {
                take(file);
            }
        },
    };
}
