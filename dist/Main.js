"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.get = void 0;
exports.load = load;
exports.unload = unload;
const Publish_js_1 = require("./editor/Publish.js");
const Journal_js_1 = require("./editor/Journal.js");
const Watch_js_1 = require("./editor/Watch.js");
const Bootstrap_js_1 = require("./editor/Bootstrap.js");
const ReloadDefine_js_1 = require("./editor/ReloadDefine.js");
const { name } = require("../package.json");
// 仅在扩展启用期间持有当前队列和模板游标
let active;
// Creator 本机预览的查询路由
exports.get = [
    {
        // 当前插件的增量查询地址
        url: "/" + name + "/changes",
        /**
         * 处理浏览器版本查询
         * @param {Incoming} req 本机预览请求
         * @param {Outgoing} res 响应对象
         */
        handle(req, res) {
            if (!active) {
                return (0, Journal_js_1.reply)(res, 410, {});
            }
            return active.journal.handle(req, res);
        },
    },
];
/**
 * 生成包含当前会话游标的内联入口
 * @param {Journal} journal 当前会话的变更记录
 * @returns {string} 模板执行的脚本片段
 */
function entry(journal) {
    // 同一 Creator 主进程内，EJS 渲染时只读取本次启用的版本号。每次保存无需重写模板
    const revision = "<%= process[Symbol.for('preview-reload." + journal.epoch + "')] ?? 0 %>";
    const url = "./" + name + "/Preview.js?epoch=" + journal.epoch + "&since=" + revision;
    const args = JSON.stringify(url) + ", url => import(url), " + ReloadDefine_js_1.ReloadDefine.RESTORE_TIMEOUT_MS;
    return "<script>(" + Bootstrap_js_1.bootstrap.toString() + ")(" + args + ");</script>";
}
/**
 * 注册预览服务并启用资源同步
 */
function load() {
    if (active) {
        return;
    }
    const journal = (0, Journal_js_1.createJournal)();
    const key = Symbol.for("preview-reload." + journal.epoch);
    try {
        (0, Publish_js_1.install)(entry(journal));
        Reflect.set(process, key, journal.version);
        const stop = (0, Watch_js_1.watch)(Editor.Message, (changes, reset) => {
            journal.publish(changes, reset);
            Reflect.set(process, key, journal.version);
        }, Editor.Project.path, journal.setScriptState);
        active = { journal: journal, stop: stop, key: key };
    }
    catch (error) {
        Reflect.deleteProperty(process, key);
        journal.close();
        (0, Publish_js_1.uninstall)();
        console.warn("[" + name + "]", error instanceof Error ? error.message : String(error));
    }
}
/**
 * 关闭监听、变更记录和模板入口
 */
function unload() {
    if (!active) {
        return;
    }
    const { journal, stop, key } = active;
    active = undefined;
    Reflect.deleteProperty(process, key);
    try {
        stop();
    }
    finally {
        journal.close();
        (0, Publish_js_1.uninstall)();
    }
}
