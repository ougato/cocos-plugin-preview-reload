"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.bootstrap = bootstrap;
/**
 * 临时关闭原生保存刷新并加载浏览器入口
 * @param {string} url 资源地址
 * @param {(url: string) => Promise<unknown>} load 浏览器模块加载方法
 * @param {number} timeout 恢复原生刷新行为的超时，单位毫秒
 */
function bootstrap(url, load, timeout) {
    if (!["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) {
        return;
    }
    const key = Symbol.for("preview-reload.restore");
    const flag = "autoReload=false";
    const start = new URL(location.href);
    let timer;
    /**
     * 还原本次追加的地址参数
     */
    function restore() {
        if (window[key] !== restore) {
            return;
        }
        delete window[key];
        clearTimeout(timer);
        try {
            const now = new URL(location.href);
            if (now.pathname !== start.pathname) {
                return;
            }
            const fields = now.search.slice(1).split("&");
            const index = fields.lastIndexOf(flag);
            if (index < 0) {
                return;
            }
            fields.splice(index, 1);
            now.search = fields.join("&");
            history.replaceState(history.state, "", now.href);
        }
        catch (error) {
            console.warn("[preview-reload] 未还原预览地址", error instanceof Error ? error.message : String(error));
        }
    }
    if (!start.search.slice(1).split("&").includes(flag)) {
        try {
            const next = new URL(start);
            next.search += (start.search ? "&" : "?") + flag;
            history.replaceState(history.state, "", next.href);
            window[key] = restore;
            timer = setTimeout(restore, timeout);
        }
        catch (error) {
            console.warn("[preview-reload] 未接管保存刷新", error instanceof Error ? error.message : String(error));
        }
    }
    load(url).catch((error) => {
        restore();
        console.warn("[preview-reload] 未加载", error instanceof Error ? error.message : String(error));
    });
}
