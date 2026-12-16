import { WebDefine } from "./WebDefine.js";
// Creator 3.8 的编译块只从本地预览同源目录获取。仅接受可独立还原的普通类
export default class Script {
    /**
     * 校验类结构并替换相同签名的原型方法
     * @param {Change} change 本次资源变更
     * @param {Valid} current 任务是否仍为最新
     * @returns {Promise<boolean>} 完成后返回是否已替换原型方法，脚本读取或解析异常时拒绝
     */
    static async updateScript(change, current) {
        if (!change.script
            || !WebDefine.CHUNK.test(change.script)
            || !change.hash
            || !current()) {
            return false;
        }
        const file = change.facade || change.script;
        if (!WebDefine.CHUNK.test(file)) {
            return false;
        }
        const module = System.get(new URL(file, location.origin).href);
        if (!module) {
            return false;
        }
        const response = await fetch(change.script, {
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.timeout(WebDefine.SCRIPT_TIMEOUT_MS),
        });
        if (!response.ok) {
            throw new Error("脚本获取失败");
        }
        const bytes = await response.arrayBuffer();
        const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        if (Array.from(hash, (n) => n.toString(16).padStart(2, "0")).join("") !== change.hash) {
            throw new Error("脚本编译版本变化");
        }
        const next = Script.methods(new TextDecoder().decode(bytes), change.format);
        if (!next || !current()) {
            return false;
        }
        const type = module[next.field];
        if (typeof type !== "function"
            || type.name !== next.name
            || Object.getPrototypeOf(type) !== Function.prototype
            || !type.prototype
            || Reflect.ownKeys(type.prototype).length !== next.list.size + 1
            || Reflect.ownKeys(type).some((key) => typeof key !== "string" || !["prototype", "length", "name"].includes(key))) {
            return false;
        }
        const oldClass = Function.prototype.toString.call(type);
        const previous = Script.methods("// #region ORIGINAL CODE\nmodule.exports = " + oldClass + "; // #endregion ORIGINAL CODE", "commonjs");
        if (!previous
            || previous.list.size !== next.list.size
            || Object.keys(module).some((key) => key !== next.field && key !== "__cjsMetaURL")) {
            return false;
        }
        const plan = [];
        for (const [name, { args, raw }] of next.list) {
            const old = Object.getOwnPropertyDescriptor(type.prototype, name);
            if (!previous.list.has(name)
                || typeof old?.value !== "function"
                || !old.writable
                || old.value.length !== args.length) {
                return false;
            }
            // 已校验的同源方法体。仅编译，不在热重载时调用。CSP 禁止时由上层回退
            const value = Function(...args, '"use strict";\n' + raw);
            plan.push([name, { ...old, value: value }]);
        }
        if (!current()) {
            return false;
        }
        for (const [name, descriptor] of plan) {
            Object.defineProperty(type.prototype, name, descriptor);
        }
        return true;
    }
    // 不能重放模块初始化或执行注册装饰器。只取没有闭包、字段和静态初始化的实例方法
    /**
     * 解析可独立替换的普通同步方法
     * @param {string} source 源数据
     * @param {string} format 编译模块格式
     * @returns {ScriptMethods | null} 可替换的方法集，不兼容时为空
     */
    static methods(source, format) {
        if (source.length > WebDefine.MAX_SOURCE_LENGTH) {
            return null;
        }
        const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
        const common = format === "commonjs";
        const method = /\s*([a-zA-Z_$][\w$]*)\s*\(([^()]*)\)\s*\{([^{}]*)\}/y;
        let body;
        if (common) {
            const original = source.match(/\/\/ #region ORIGINAL CODE([\s\S]*?)\/\/ #endregion ORIGINAL CODE/);
            if (!original) {
                return null;
            }
            body = original[1]
                .replace(/\/\*[\s\S]*?\*\//g, "")
                .trim()
                .match(/^module\.exports\s*=\s*class\s+(\w+)\s*\{([\s\S]*)\};?$/);
        }
        else {
            if (!/^System\.register\(\["cc"\],/.test(code)) {
                return null;
            }
            const match = code.match(/_cclegacy\._RF\.push\([^\n]+\);\s*_export\("(\w+)",\s*(\w+)\s*=\s*class\s+(\w+)\s*\{([\s\S]*)\}\);\s*_cclegacy\._RF\.pop\(\);\s*_crd = false;\s*\}\s*\};\s*\}\);\s*$/);
            if (!match || match[2] !== match[3]) {
                return null;
            }
            body = ["", match[3], match[4], match[1]];
        }
        if (!body || /[\x60#\\]/.test(body[2])) {
            return null;
        }
        const list = new Map();
        const text = body[2].trim();
        let offset = 0;
        while (offset < text.length) {
            method.lastIndex = offset;
            const item = method.exec(text);
            if (!item
                || WebDefine.SPECIAL.has(item[1])
                || list.has(item[1])) {
                return null;
            }
            const args = item[2].trim() ? item[2].split(",").map((s) => s.trim()) : [];
            if (args.some((arg) => !/^[A-Za-z_$][\w$]*$/.test(arg))) {
                return null;
            }
            const raw = item[3];
            if (/['"]/.test(raw)
                || raw.includes("/*")
                || raw.includes("//")) {
                return null;
            }
            const names = raw.matchAll(/[A-Za-z_$][\w$]*/g);
            for (const token of names) {
                if (raw[token.index - 1] === "." || args.includes(token[0])) {
                    continue;
                }
                if (!/^(this|return|true|false|undefined|null|if|else|typeof|Math|Number|String|Boolean)$/.test(token[0])) {
                    return null;
                }
            }
            list.set(item[1], {
                args: args,
                raw: raw,
            });
            offset = method.lastIndex;
        }
        return list.size ? { name: body[1], field: body[3] || "default", list: list } : null;
    }
}
