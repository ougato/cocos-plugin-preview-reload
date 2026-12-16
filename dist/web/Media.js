import { WebDefine } from "./WebDefine.js";
import PatchAssets from "./PatchAssets.js";
import MediaImage from "./MediaImage.js";
export default class Media {
    /**
     * 更新已加载的图片、文本或
     * @param {Engine} cc 预览引擎
     * @param {Change} change 本次资源变更
     * @param {Valid} current 任务是否仍为最新
     * @returns {Promise<boolean>} 完成后返回是否已同步缓存资源，读取或解析失败时拒绝
     */
    static async media(cc, change, current) {
        if (change.meta || !current()) {
            return false;
        }
        const { uuid, path, hash } = change;
        const cache = cc.assetManager.assets;
        const asset = cache.get(uuid);
        const valid = () => current()
            && cache.get(uuid) === asset
            && cc.isValid(asset, true);
        if (!asset || !valid()) {
            return false;
        }
        const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
        if (WebDefine.IMAGES.has(ext)
            && cc.ImageAsset
            && asset instanceof cc.ImageAsset) {
            return MediaImage.replaceImage(cc, change, asset, ext, valid);
        }
        const json = cc.JsonAsset && asset.constructor === cc.JsonAsset;
        const text = cc.TextAsset && asset.constructor === cc.TextAsset;
        if ((!json
            && !text)
            || !hash) {
            return false;
        }
        const { bytes } = await PatchAssets.readImport(cc, uuid, hash);
        if (!valid()
            || (json
                && bytes.byteLength > WebDefine.MAX_JSON_BYTES)) {
            return false;
        }
        const data = JSON.parse(new TextDecoder().decode(bytes));
        if (!PatchAssets.isRecord(data)) {
            return false;
        }
        if (text) {
            if (data.__type__ !== "cc.TextAsset" || typeof data.text !== "string") {
                return false;
            }
            asset.text = data.text;
            return asset.text === data.text;
        }
        if (data.__type__ !== "cc.JsonAsset" || !Object.hasOwn(data, "json")) {
            return false;
        }
        const old = asset.json;
        const value = data.json;
        if (old && typeof old === "object") {
            if (!value
                || typeof value !== "object"
                || Array.isArray(old) !== Array.isArray(value)) {
                return false;
            }
            const actions = [];
            if (!Media.planJson(old, value, actions, new WeakSet())) {
                return false;
            }
            for (const action of actions) {
                action();
            }
            return true;
        }
        asset.json = value;
        return asset.json === value;
    }
    // 只修改可写的纯 JSON 树。先检查完整变更，遇到冻结对象、访问器或共享子树时不部分写入
    /**
     * 核对可写性并生成保留原引用的修改操作
     * @param {object} previous 修改前的数据
     * @param {object} next 修改后的数据
     * @param {Action[]} actions 延后提交的写入操作
     * @param {WeakSet<object>} visited 已检查的对象
     * @param {number} depth 当前递归深度
     * @returns {boolean} 核对可写性并生成保留原引用的修改操作
     */
    static planJson(previous, next, actions, visited, depth = 0) {
        if (depth > WebDefine.MAX_JSON_DEPTH
            || visited.has(previous)
            || !Object.isExtensible(previous)) {
            return false;
        }
        visited.add(previous);
        const array = Array.isArray(previous);
        if (Object.getPrototypeOf(previous) !== (array ? Array.prototype : Object.prototype)) {
            return false;
        }
        if (array && !Object.getOwnPropertyDescriptor(previous, "length")?.writable) {
            return false;
        }
        for (const key of Object.keys(previous)) {
            if (actions.length >= WebDefine.MAX_UPDATES) {
                return false;
            }
            const property = Object.getOwnPropertyDescriptor(previous, key);
            if (!property?.writable || !property.configurable) {
                return false;
            }
            if (!Object.hasOwn(next, key)) {
                actions.push(() => {
                    Reflect.deleteProperty(previous, key);
                });
            }
        }
        for (const key of Object.keys(next)) {
            if (actions.length >= WebDefine.MAX_UPDATES) {
                return false;
            }
            const value = Reflect.get(next, key);
            const property = Object.getOwnPropertyDescriptor(previous, key);
            if (property && !property.enumerable) {
                return false;
            }
            const old = property?.value;
            if (old === value) {
                continue;
            }
            if (old
                && value
                && typeof old === "object"
                && typeof value === "object"
                && Array.isArray(old) === Array.isArray(value)) {
                if (!Media.planJson(old, value, actions, visited, depth + 1)) {
                    return false;
                }
            }
            else {
                // defineProperty 避免触发继承的 setter，包括 __proto__
                actions.push(() => Object.defineProperty(previous, key, {
                    value: value,
                    writable: true,
                    configurable: true,
                    enumerable: true,
                }));
            }
        }
        if (array
            && Array.isArray(next)
            && previous.length !== next.length) {
            actions.push(() => {
                Reflect.set(previous, "length", next.length);
            });
        }
        return true;
    }
}
