"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const path = require("path");
const fs = require("fs");
const crypto_1 = require("crypto");
const ReloadDefine_js_1 = require("./ReloadDefine.js");
const Script_js_1 = require("./Script.js");
class Imports {
    // 文件写入、资源导入、编译完成可能先后抵达。重试期间后续同资源保存会撤销旧任务
    /**
     * 等待导入或编译完成，超过重试上限时拒绝
     * @param {string} root 工程根目录
     * @param {Change} change 本次资源变更
     * @param {ReadSignal} signal 取消信号
     * @param {CompileCache} cache 当前批次的读取缓存
     * @returns {Promise<Verified>} 导入确认后返回变更和签名，超时或取消时拒绝
     */
    static async imported(root, change, signal, cache = {}) {
        for (const ms of ReloadDefine_js_1.ReloadDefine.SAMPLE_DELAYS) {
            if (ms) {
                await new Promise((resolve) => {
                    signal.throwIfAborted();
                    /** 到期或取消时立即释放计时器和监听 */
                    const finish = () => {
                        clearTimeout(timer);
                        signal.removeEventListener("abort", finish);
                        resolve();
                    };
                    const timer = setTimeout(finish, ms);
                    signal.addEventListener("abort", finish);
                });
            }
            signal.throwIfAborted();
            try {
                const read = () => ReloadDefine_js_1.ReloadDefine.SCRIPT.test(change.path)
                    ? Script_js_1.default.compiled(root, change, signal, cache)
                    : Imports.inspect(root, change, signal);
                const result = await (cache.limit ? cache.limit(read, signal) : read());
                if (result) {
                    return result;
                }
            }
            catch (error) {
                if (error instanceof RangeError || signal.aborted) {
                    throw error;
                }
            }
        }
        throw new Error("未确认导入或编译完成 " + change.path);
    }
    // 引擎实际请求导入产物。只对可热替换的类型计算摘要，不加载大文件到 JS 堆
    /**
     * 流式计算文件摘要并响应取消
     * @param {string} file 文件路径
     * @param {ReadSignal} signal 取消信号
     * @returns {Promise<string>} 完成后返回十六进制摘要，取消或读取失败时拒绝
     */
    static async digest(file, signal) {
        const hash = (0, crypto_1.createHash)("sha256");
        const stream = fs.createReadStream(file);
        const abort = () => {
            stream.destroy(new Error("已取消摘要读取"));
        };
        signal.addEventListener("abort", abort);
        try {
            signal.throwIfAborted();
            for await (const bytes of stream) {
                hash.update(bytes);
            }
        }
        finally {
            signal.removeEventListener("abort", abort);
            stream.destroy();
        }
        return hash.digest("hex");
    }
    /**
     * 定位浏览器实际请求的导入文件
     * @param {string} root 工程根目录
     * @param {Change} change 本次资源变更
     * @returns {string | undefined} 可读取的导入路径，无需读取时为空
     */
    static artifact(root, change) {
        const ext = path.extname(change.path).toLowerCase();
        if (!ReloadDefine_js_1.ReloadDefine.IMAGE.test(ext) && !ReloadDefine_js_1.ReloadDefine.SERIALIZED.test(ext)) {
            return;
        }
        const id = change.uuid;
        // Creator 3.8 将 BMP 转成 PNG 写入 library，摘要必须来自浏览器读取的文件
        const suffix = ext === ".bmp" ? ".png" : ext;
        return path.join(root, "library", id.slice(0, 2), id + (ReloadDefine_js_1.ReloadDefine.IMAGE.test(ext) ? suffix : ".json"));
    }
    /**
     * 检查导入产物及摘要计算前后的文件状态
     * @param {string} root 工程根目录
     * @param {Change} change 本次资源变更
     * @param {ReadSignal} signal 取消信号
     * @returns {Promise<Verified | undefined>} 读取完成后返回稳定版本，尚未稳定时返回空值
     */
    static async inspect(root, change, signal) {
        const source = path.join(root, change.path);
        const target = Imports.artifact(root, change);
        // 粒子等导入器会在广播前写回 .meta。延迟到达的文件事件属于同一次导入
        const [before, output, meta] = await Promise.all([
            fs.promises.stat(source),
            target && fs.promises.stat(target),
            Imports.digest(source + ".meta", signal).catch((error) => {
                if (!(error instanceof Error)
                    || !("code" in error)
                    || error.code !== "ENOENT") {
                    throw error;
                }
                return "";
            }),
        ]);
        if (output
            && (!output.size
                || output.mtimeMs < before.mtimeMs)) {
            return;
        }
        let hash;
        if (target && output) {
            if (output.size > ReloadDefine_js_1.ReloadDefine.MAX_HASH_BYTES) {
                throw new RangeError("导入文件超出热替换范围");
            }
            hash = await Imports.digest(target, signal);
            const [after, end] = await Promise.all([fs.promises.stat(source), fs.promises.stat(target)]);
            if (end.mtimeMs !== output.mtimeMs
                || end.size !== output.size
                || after.mtimeMs !== before.mtimeMs
                || after.size !== before.size) {
                return;
            }
        }
        return {
            sourceStamp: {
                size: before.size,
                mtimeMs: before.mtimeMs,
            },
            signature: [change.path, hash || before.mtimeMs, meta].join("|"),
            change: hash ? { ...change, hash: hash } : change,
        };
    }
}
exports.default = Imports;
