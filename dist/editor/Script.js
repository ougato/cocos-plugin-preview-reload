"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const path = require("path");
const fs = require("fs/promises");
const crypto_1 = require("crypto");
const url_1 = require("url");
const ReloadDefine_js_1 = require("./ReloadDefine.js");
class Script {
    /**
     * 核对脚本源码、映射和编译产物是否同版
     * @param {string} root 工程根目录
     * @param {Change} change 本次资源变更
     * @param {ReadSignal} signal 取消信号
     * @param {CompileCache} cache 当前批次的读取缓存
     * @returns {Promise<Verified | undefined>} 产物一致时返回验证结果，否则等待下一次检查
     */
    static async compiled(root, change, signal, cache) {
        const directory = path.join(root, "temp/programming/packer-driver/targets/preview");
        const source = path.join(root, change.path);
        const before = await fs.stat(source);
        const age = Date.now() - before.mtimeMs;
        // Creator 在 Windows 上通过改名替换索引，刚保存时避免打开仍待替换的旧文件
        if (process.platform === "win32"
            && cache.started !== undefined
            && before.mtimeMs >= cache.started
            && age >= 0
            && age < ReloadDefine_js_1.ReloadDefine.INDEX_SETTLE_MS) {
            return;
        }
        if (age >= 0 && age < ReloadDefine_js_1.ReloadDefine.RECHECK_MS) {
            const index = await fs.stat(path.join(directory, "main-record.json"));
            if (index.mtimeMs < before.mtimeMs) {
                return;
            }
        }
        signal.throwIfAborted();
        const { modules, imports } = await Script.index(directory, cache);
        let url = (0, url_1.pathToFileURL)(source).href;
        if (!modules[url]) {
            // Windows 临时工程可能使用长路径或 8.3 短路径
            url = Object.keys(modules).find((key) => modules[key].mTimestamp?.uuid === change.uuid) ?? "";
        }
        const record = modules[url];
        if (!record
            || record.mTimestamp?.uuid !== change.uuid
            || !Number.isFinite(record.mTimestamp.mtime)
            || Math.abs(record.mTimestamp.mtime - before.mtimeMs) > ReloadDefine_js_1.ReloadDefine.MTIME_EPSILON_MS
            || !record.type
            || !record.chunkId
            || !/^[\da-f]{40}$/i.test(record.chunkId)) {
            return;
        }
        const relative = "./chunks/" + record.chunkId.slice(0, 2) + "/" + record.chunkId + ".js";
        const target = path.join(directory, relative);
        signal.throwIfAborted();
        const options = {
            encoding: "utf8",
        };
        if (typeof AbortSignal !== "undefined" && signal instanceof AbortSignal) {
            options.signal = signal;
        }
        const [code, mapText, original] = await Promise.all([
            fs.readFile(target, options),
            fs.readFile(target + ".map", options),
            fs.readFile(source, options),
        ]);
        const map = JSON.parse(mapText);
        if (!code.startsWith("System.register(")
            || !Script.isMap(map)
            || !Array.isArray(map.sourcesContent)) {
            return;
        }
        // 3.8.7 擦除纯类型命名空间后只留下空注册体，没有任何源码映射
        // 仍要求 UUID、源码时间、编译块及映射同版，不对有运行逻辑的模块放宽检查
        const empty = record.type === "esm" &&
            /\.ts$/i.test(source) &&
            map.version === 3 &&
            map.mappings === "" &&
            Array.isArray(map.sources) &&
            map.sources.length === 0 &&
            map.sourcesContent.length === 0 &&
            /_cclegacy\._RF\.push\([^)\r\n]*\);\s*_cclegacy\._RF\.pop\(\);/.test(code);
        if (empty) {
            const [chunk, mapping] = await Promise.all([fs.stat(target), fs.stat(target + ".map")]);
            if (Math.min(chunk.mtimeMs, mapping.mtimeMs) < before.mtimeMs) {
                return;
            }
        }
        else {
            const matchesSource = (text) => {
                if (typeof text !== "string") {
                    return false;
                }
                // CommonJS 的源映射是由 Creator 生成的包装模块，只有标记区内是业务源文件
                const content = record.type === "commonjs"
                    ? text.match(/\/\/ #region ORIGINAL CODE([\s\S]*?)\/\/ #endregion ORIGINAL CODE/)?.[1]
                    : text;
                return (content?.trim() === original.trim() ||
                    (record.type === "commonjs" && content?.replace(/^ /gm, "").trim() === original.trim()));
            };
            if (!map.sourcesContent.some(matchesSource)) {
                return;
            }
        }
        const after = await fs.stat(source);
        if (before.mtimeMs !== after.mtimeMs || before.size !== after.size) {
            return;
        }
        const script = "/scripting/x/" + relative.slice(2);
        const hash = (0, crypto_1.createHash)("sha256").update(code).digest("hex");
        const data = { ...change, script: script, format: record.type, hash: hash };
        if (imports[url]
            && imports[url] !== relative
            && ReloadDefine_js_1.ReloadDefine.CHUNK.test(imports[url])) {
            data.facade = "/scripting/x/" + imports[url].slice(2);
        }
        // 绑定插件读取继承链可能触发首次资源通知。核对源码映射后，只有源码和编译块
        // 都早于本次监听时才可作为初始基线。新编译、元数据变化和已知版本回退照常发布
        const baseline = !change.meta &&
            Math.max(after.mtimeMs, after.birthtimeMs) < (cache.started ?? 0) &&
            (await fs.stat(target)).mtimeMs < (cache.started ?? 0);
        return { signature: [change.path, hash, data.facade].join("|"), change: data, baseline: baseline };
    }
    /**
     * 判断普通 JS 是否未进入本轮预览编译，索引缺失时仍按编译未完成处理
     * @param {string} root 工程根目录
     * @param {Change} change 脚本变更
     * @param {CompileCache} cache 当前批次的编译索引
     * @returns {Promise<boolean>} 两份有效索引均未收录该脚本时返回真
     */
    static async unlisted(root, change, cache) {
        if (!/\.js$/i.test(change.path) || !cache.read) {
            return false;
        }
        try {
            const { modules, imports } = await cache.read;
            const url = (0, url_1.pathToFileURL)(path.join(root, change.path)).href;
            return Object.keys(imports).length > 0
                && Object.keys(modules).length > 0
                && !(url in imports)
                && !(url in modules)
                && !Object.values(modules).some((record) => record.mTimestamp?.uuid === change.uuid);
        }
        catch {
            return false;
        }
    }
    /**
     * 编译结束后批量查询此前未入图的普通脚本
     * @param {string} root 工程根目录
     * @param {Change[]} changes 待复查的脚本快照
     * @returns {Promise<Change[]>} 已出现编译记录的脚本，索引不可读时拒绝
     */
    static async indexed(root, changes) {
        const directory = path.join(root, "temp/programming/packer-driver/targets/preview");
        const { modules } = await Script.index(directory, {});
        const ids = new Set(Object.values(modules).map((record) => record.mTimestamp?.uuid));
        return changes.filter((change) => ids.has(change.uuid));
    }
    // 同批脚本共享一次编译索引读取，下一轮重试重新核对索引时间
    /**
     * 按修改时间和大小复用脚本索引
     * @param {string} directory 编译目录
     * @param {CompileCache} cache 当前批次的读取缓存
     * @returns {NonNullable<CompileCache["read"]>} 读取完成后返回编译索引，文件不可用时拒绝
     */
    static async index(directory, cache) {
        const file = path.join(directory, "main-record.json");
        const stat = await fs.stat(file);
        if (!cache.read
            || cache.mtime !== stat.mtimeMs
            || cache.size !== stat.size) {
            cache.mtime = stat.mtimeMs;
            cache.size = stat.size;
            cache.read = Script.readIndex(directory);
        }
        try {
            return await cache.read;
        }
        catch (error) {
            cache.read = undefined;
            throw error;
        }
    }
    /**
     * 检查编译索引中的对象映射
     * @param {unknown} value 解析后的数据
     * @returns {value is Record<string, unknown>} 是否为非数组对象
     */
    static isMap(value) {
        return typeof value === "object"
            && value !== null
            && !Array.isArray(value);
    }
    /**
     * 读取同批脚本的模块和路径，内置模块可能只提供数值时间戳
     * @param {string} directory 编译目录
     * @returns {Promise<CompileIndex>} 索引完整时返回编译记录，文件缺失或损坏时拒绝
     */
    static async readIndex(directory) {
        const [recordText, mapText] = await Promise.all([
            fs.readFile(path.join(directory, "main-record.json"), "utf8"),
            fs.readFile(path.join(directory, "import-map.json"), "utf8"),
        ]);
        const record = JSON.parse(recordText);
        const map = JSON.parse(mapText);
        if (!Script.isMap(record)
            || !Script.isMap(record.modules)
            || !Script.isMap(map)
            || !Script.isMap(map.imports)) {
            throw new Error("编译索引格式错误");
        }
        const modules = Object.create(null);
        const imports = Object.create(null);
        for (const [url, item] of Object.entries(record.modules)) {
            if (!Script.isMap(item)
                || (item.chunkId !== undefined && typeof item.chunkId !== "string")
                || (item.type !== undefined && typeof item.type !== "string")) {
                throw new Error("编译模块格式错误");
            }
            const entry = {
                chunkId: item.chunkId,
                type: item.type,
            };
            const stamp = item.mTimestamp;
            if (Script.isMap(stamp)
                && typeof stamp.uuid === "string"
                && typeof stamp.mtime === "number") {
                entry.mTimestamp = {
                    uuid: stamp.uuid,
                    mtime: stamp.mtime,
                };
            }
            modules[url] = entry;
        }
        for (const [url, relative] of Object.entries(map.imports)) {
            if (typeof relative !== "string") {
                throw new Error("脚本路径格式错误");
            }
            imports[url] = relative;
        }
        return {
            modules: modules,
            imports: imports,
        };
    }
}
exports.default = Script;
