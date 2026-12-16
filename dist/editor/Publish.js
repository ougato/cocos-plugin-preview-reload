"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.install = install;
exports.uninstall = uninstall;
const crypto_1 = require("crypto");
const fs = require("fs");
const path = require("path");
const ReloadDefine_js_1 = require("./ReloadDefine.js");
const { name } = require("../../package.json");
const hook = '<% try { include("../extensions/' +
    name +
    '/package.json"); %><%- include("./' +
    name +
    '/entry.ejs") %><% } catch {} %>';
const owned = "\n        <%# " + name + ":begin %>" + hook + "<%# " + name + ":end %>";
// 仅清理插件创建且未被用户修改的模板
const generated = "<%# Creator preview extensions %>";
let installed;
/**
 * 计算生成文件的归属摘要
 * @param {string} file 文件路径
 * @param {string} body 文件内容
 * @returns {string} 归属校验摘要
 */
function checksum(file, body) {
    let text = body.replace(/\r\n/g, "\n");
    if (file === "entry.ejs") {
        text = text.replace(/process\.pid === [0-9]+/, "process.pid === PID").replace(/[a-f0-9-]{36}/g, "UUID");
    }
    return (0, crypto_1.createHash)("sha256").update(text).digest("hex");
}
/**
 * 按文件名与原始内容核对整组产物，防止将改动过的文件视为旧版本
 * @param {Map<string, string>} files 不含摘要本身的生成文件
 * @returns {string} 整组文件的摘要
 */
function generation(files) {
    const entries = [...files].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
    return (0, crypto_1.createHash)("sha256").update(JSON.stringify(entries)).digest("hex");
}
/**
 * 查询路径自身，仅允许目标不存在
 * @param {string} file 待检查路径
 * @returns {fs.Stats | undefined} 路径属性或空值
 */
function statPath(file) {
    try {
        return fs.lstatSync(file);
    }
    catch (error) {
        if (!(error instanceof Error)
            || !("code" in error)
            || error.code !== "ENOENT") {
            throw error;
        }
        return undefined;
    }
}
/**
 * 判断路径是否为无其他硬链接的普通文件
 * @param {string} file 文件路径
 * @returns {boolean} 路径是否为无其他硬链接的普通文件
 */
function ordinary(file) {
    const stat = statPath(file);
    return !!stat && stat.isFile() && stat.nlink === 1;
}
/**
 * 读取当前编辑器的预览模板
 * @returns {string} 官方模板及归属标记
 */
function stock() {
    const candidates = [
        Editor.App.path,
        ...["app.asar", "app.asar.unpacked"].map((file) => process.resourcesPath && path.join(process.resourcesPath, file)),
    ];
    for (const root of candidates.filter(Boolean)) {
        if (!root) {
            continue;
        }
        const file = path.join(root, "builtin", "preview", "static", "views", "index.ejs");
        if (fs.existsSync(file)) {
            return generated + "\n" + fs.readFileSync(file, "utf8");
        }
    }
    throw new Error("找不到当前 Creator 的官方预览模板");
}
// 每个扩展只维护自己的入口。已有固定入口时不写项目模板
/**
 * 检查目录归属并安装本会话的预览入口
 * @param {string} script 脚本入口
 * @returns {string} 生成目录路径
 */
function install(script) {
    if (installed) {
        return installed.directory;
    }
    const entryBody = "<% if (process.pid === " + process.pid + ") { %>" + script + "<% } %>";
    const root = path.join(Editor.Project.path, "preview-template");
    const template = path.join(root, "index.ejs");
    const directory = path.join(root, name);
    if (fs.existsSync(path.join(root, "index.html"))) {
        throw new Error("index.html 覆盖了 Creator 预览模板");
    }
    const templateStat = statPath(template);
    const rootStat = statPath(root);
    if (rootStat?.isSymbolicLink()
        || (templateStat
            && !ordinary(template))) {
        throw new Error("预览模板路径冲突");
    }
    const original = templateStat ? fs.readFileSync(template, "utf8") : stock();
    const managed = original.includes("<%# creator-preview-entries-v1 %>");
    const anchor = /<%-\s*include\(cocosTemplate[^%]*%>/;
    const html = /<\/body\s*>/gi;
    if (!managed
        && !original.includes(hook)
        && !anchor.test(original)
        && original.match(html)?.length !== 1) {
        throw new Error("模板缺少 Creator 启动入口或唯一的 body 结束标签，未修改模板");
    }
    if (original.split(hook).length > 2 || original.split("<%# creator-preview-entries-v1 %>").length > 2) {
        throw new Error("预览模板包含重复入口");
    }
    const addition = !managed && (original.includes(owned) || !original.includes(hook)) ? owned : "";
    const marker = path.join(directory, ".gitignore");
    const signature = "# " + name + " generated\n*\n";
    const source = path.join(__dirname, "..", "web");
    const files = new Map();
    for (const file of fs.readdirSync(source)) {
        if (file === "package.json") {
            continue;
        }
        if (!/^[A-Z]\w*\.js$/.test(file)) {
            throw new Error("静态文件名异常 " + file);
        }
        files.set(file, fs.readFileSync(path.join(source, file), "utf8"));
    }
    const obsolete = [];
    const record = ReloadDefine_js_1.ReloadDefine.GENERATION_FILE;
    const existing = new Map();
    if (statPath(directory)) {
        if (!fs.lstatSync(directory).isDirectory()) {
            throw new Error("生成目录不能是链接");
        }
        const managedFiles = ordinary(marker) && fs.readFileSync(marker, "utf8") === signature;
        for (const file of fs.readdirSync(directory)) {
            const location = path.join(directory, file);
            if (!ordinary(location)) {
                throw new Error("生成路径冲突 " + file);
            }
            existing.set(file, fs.readFileSync(location, "utf8"));
        }
        const digest = existing.get(record);
        existing.delete(record);
        if (digest !== undefined) {
            if (!managedFiles || digest !== generation(existing)) {
                throw new Error("生成目录已被修改，请备份后移出 " + directory + " 并重载扩展");
            }
            obsolete.push(path.join(directory, record));
        }
        for (const [file, body] of existing) {
            const location = path.join(directory, file);
            if (managedFiles
                && (file === ".gitignore"
                    || files.get(file) === body)) {
                continue;
            }
            const previous = file === "entry.ejs.tmp" ? "entry.ejs" : file;
            const hash = checksum(previous, body);
            if (managedFiles
                && ((digest !== undefined && (file === "entry.ejs" || /^[A-Z]\w*\.js$/.test(file)))
                    || ReloadDefine_js_1.ReloadDefine.GENERATED_HASHES[previous] === hash
                    || (file === "entry.ejs"
                        && checksum(file, entryBody) === hash))) {
                obsolete.push(location);
            }
            else {
                throw new Error("保留已有文件，请检查 " + location);
            }
        }
    }
    fs.mkdirSync(directory, {
        recursive: true,
    });
    files.set(".gitignore", signature);
    files.set("entry.ejs", entryBody);
    files.set(record, generation(files));
    installed = { directory: directory, template: template, addition: addition, files: files };
    try {
        for (const location of obsolete) {
            fs.unlinkSync(location);
        }
        for (const [file, body] of files) {
            const dest = path.join(directory, file);
            if (!fs.existsSync(dest)) {
                fs.writeFileSync(dest, body, {
                    flag: "wx",
                });
            }
        }
        const next = managed || original.includes(hook)
            ? original
            : anchor.test(original)
                ? original.replace(anchor, (match) => match + addition)
                : original.replace(html, (match) => addition + match);
        if (next !== original) {
            fs.writeFileSync(template, next, {
                flag: templateStat ? "w" : "wx",
            });
        }
        return directory;
    }
    catch (error) {
        uninstall();
        throw error;
    }
}
/**
 * 仅撤回本会话未被修改的文件和模板片段
 */
function uninstall() {
    if (!installed) {
        return;
    }
    const { directory, template, addition, files } = installed;
    installed = undefined;
    if (statPath(path.dirname(directory))?.isSymbolicLink()) {
        return;
    }
    if (addition && ordinary(template)) {
        const text = fs.readFileSync(template, "utf8");
        const next = text.replace(addition.replace("\n", "\r\n"), "").replace(addition, "");
        if (text !== next) {
            if (next.startsWith(generated) && next === stock()) {
                fs.unlinkSync(template);
            }
            else {
                fs.writeFileSync(template, next);
            }
        }
    }
    if (!statPath(directory)?.isDirectory()) {
        return;
    }
    for (const [file, body] of files) {
        const location = path.join(directory, file);
        if (ordinary(location) && fs.readFileSync(location, "utf8") === body) {
            fs.unlinkSync(location);
        }
        else if (fs.existsSync(location)) {
            console.warn("[preview-reload] 保留已修改文件", location);
        }
    }
    if (!fs.readdirSync(directory).length) {
        fs.rmdirSync(directory);
    }
}
