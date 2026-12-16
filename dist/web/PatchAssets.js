import { WebDefine } from "./WebDefine.js";
const sessions = new WeakMap();
export default class PatchAssets {
    /**
     * 校验导入数据的对象结构，字段由各资源类型单独核对
     * @param {unknown} value 解析后的数据
     * @returns {value is Record<string, unknown>} 是否为非数组对象
     */
    static isRecord(value) {
        return typeof value === "object"
            && value !== null
            && !Array.isArray(value);
    }
    /**
     * 获取预制体信息，Creator 3.8.0 尚未公开对应的访问器
     * @param {RuntimeObject} node 待检查节点
     * @returns {RuntimeObject | undefined} 节点所属的预制体信息
     */
    static prefabInfo(node) {
        return node?.prefab ?? node?._prefab;
    }
    /**
     * 获取同源资源并校验导入摘要
     * @param {Engine} cc 预览引擎
     * @param {string} uuid 资源唯一标识
     * @param {string} expected 预期摘要
     * @param {string} nativeExt 原生文件扩展名
     * @returns {Promise<AssetBytes>} 校验通过后返回内容与摘要，网络或摘要异常时拒绝
     */
    static async readImport(cc, uuid, expected, nativeExt) {
        // 与编辑器的导入产物路径一致，热替换与刷新后校验共用
        if (nativeExt?.toLowerCase() === ".bmp") {
            nativeExt = ".png";
        }
        const path = cc.assetManager.utils.getUrlWithUuid(uuid, nativeExt ? { isNative: true, nativeExt: nativeExt } : { isNative: false });
        const url = new URL(path, location.href);
        if (url.origin !== location.origin) {
            throw new Error("非本地预览资源");
        }
        if (expected) {
            url.searchParams.set("revision", expected);
        }
        const result = await fetch(url, {
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.timeout(WebDefine.ASSET_TIMEOUT_MS),
        });
        if (!result.ok) {
            throw new Error("预览资源读取失败 " + result.status);
        }
        const bytes = await result.arrayBuffer();
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        const hash = Array.from(digest, (n) => n.toString(16).padStart(2, "0")).join("");
        if (expected && expected !== hash) {
            throw new Error("预览资源与导入版本不一致");
        }
        return { hash: hash, bytes: bytes };
    }
    /**
     * 建立页面实例索引和场景基线
     * @param {Engine} cc 预览引擎
     * @returns {() => void} 释放索引和监听的回调
     */
    static prepare(cc) {
        const existing = sessions.get(cc);
        if (existing) {
            return existing.dispose;
        }
        const event = cc.Node.EventType.CHILD_ADDED;
        const launch = cc.Director.EVENT_AFTER_SCENE_LAUNCH;
        const proto = cc.Node.prototype;
        const parent = Object.getOwnPropertyDescriptor(proto, "setParent");
        const watches = new Set();
        const observed = new WeakSet();
        const roots = new Set();
        const groups = new Map();
        /**
         * 判断弱引用是否指向已登记的预制体根
         * @param {WeakRef<RuntimeObject>} ref 实例弱引用
         * @returns {ref is RootRef} 弱引用是否指向已登记的预制体根
         */
        function isRoot(ref) {
            return "uuid" in ref;
        }
        /**
         * 移除失效的弱引用和空分组
         * @param {WeakRef<RuntimeObject>} ref 实例弱引用
         */
        function forget(ref) {
            watches.delete(ref);
            if (!isRoot(ref) || !roots.delete(ref)) {
                return;
            }
            const group = groups.get(ref.uuid);
            if (!group) {
                return;
            }
            group.delete(ref);
            if (!group.size) {
                groups.delete(ref.uuid);
            }
        }
        const registry = new FinalizationRegistry(forget);
        const state = {
            roots: roots,
            groups: groups,
            forget: forget,
            dispose: dispose,
            /**
             * 判断预制体工厂是否仍由本会话接管
             * @returns {boolean} 预制体工厂是否仍由本会话接管
             */
            get observesFactory() {
                return factory?._instantiate === instantiate;
            },
            templates: new WeakMap(),
            owners: new WeakMap(),
            indexed: () => proto.setParent === setParent,
        };
        // 3.8 允许在任何节点挂载前预建对象池。只观察模板工厂返回值，保留参数、身份和异常
        const factory = cc.Prefab?.prototype;
        const original = factory && Object.getOwnPropertyDescriptor(factory, "_instantiate");
        /**
         * 调用原始工厂并登记新实例
         * @param {RuntimeObject} this 当前引擎实例
         * @param {unknown[]} args 调用参数
         * @returns {unknown} 原工厂返回的实例
         */
        function instantiate(...args) {
            const instance = Reflect.apply(original.value, this, args);
            if (sessions.get(cc) === state
                && instance
                && typeof instance === "object") {
                scan(instance);
            }
            return instance;
        }
        const tracked = new WeakSet();
        /**
         * 按资源标识登记根实例
         * @param {RuntimeObject} node 节点对象
         */
        function track(node) {
            const info = PatchAssets.prefabInfo(node);
            if (!info?.asset
                || info.root !== node
                || tracked.has(node)) {
                return;
            }
            tracked.add(node);
            const ref = Object.assign(new WeakRef(node), {
                uuid: String(info.asset.uuid),
            });
            if (!groups.has(ref.uuid)) {
                groups.set(ref.uuid, new Set());
            }
            groups.get(ref.uuid)?.add(ref);
            roots.add(ref);
            registry.register(node, ref, ref);
        }
        // 批量接入时只读子树，只有实际的预制体根需要持久记录。未挂载的实例由工厂覆盖
        /**
         * 遍历刚接入的子树并登记预制体
         * @param {RuntimeObject} node 节点对象
         */
        function scan(node) {
            if (!node) {
                return;
            }
            track(node);
            const children = node.children;
            for (let i = 0; i < children.length; i++) {
                scan(children[i]);
            }
        }
        /**
         * 委托原始挂载逻辑并使相关模板索引失效
         * @param {RuntimeObject} this 当前引擎实例
         * @param {unknown[]} args 调用参数
         * @returns {unknown} 原挂载方法的返回值
         */
        function setParent(...args) {
            if (!parent) {
                throw new Error("缺少父节点接口");
            }
            const previous = this.parent;
            const result = Reflect.apply(parent.value, this, args);
            if (sessions.get(cc) === state && this.parent !== previous) {
                // 模板可被原地编辑。移出与移入都需要使外层编译索引失效
                const before = state.owners.get(previous);
                if (before) {
                    state.templates.delete(before);
                }
                const after = state.owners.get(this.parent);
                if (after) {
                    state.templates.delete(after);
                }
                if (this.parent) {
                    scan(this);
                }
            }
            return result;
        }
        // 无法接管挂载入口时沿用事件监听，并在保存时复核场景
        /**
         * 挂载接口不可写时改用子节点事件
         * @param {RuntimeObject} node 节点对象
         */
        function observe(node) {
            if (!node || observed.has(node)) {
                return;
            }
            observed.add(node);
            const ref = new WeakRef(node);
            watches.add(ref);
            registry.register(node, ref, ref);
            track(node);
            node.on(event, observe);
            for (const child of node.children) {
                observe(child);
            }
        }
        /**
         * 切换场景时建立独立基线
         * @param {RuntimeObject} scene 场景对象
         */
        function start(scene) {
            if (!scene) {
                return;
            }
            if (state.indexed()) {
                scan(scene);
            }
            else {
                observe(scene);
            }
            state.scene = scene;
            state.baseline = scene.uuid ? PatchAssets.readImport(cc, scene.uuid).catch(() => null) : null;
        }
        /**
         * 解除本会话的监听和钩子
         */
        function dispose() {
            if (sessions.get(cc) !== state) {
                return;
            }
            sessions.delete(cc);
            if (factory?._instantiate === instantiate) {
                Object.defineProperty(factory, "_instantiate", original);
            }
            if (parent && state.indexed()) {
                Object.defineProperty(proto, "setParent", parent);
            }
            cc.director.off(launch, start);
            for (const ref of roots) {
                registry.unregister(ref);
            }
            for (const ref of watches) {
                registry.unregister(ref);
                const node = ref.deref();
                if (node && cc.isValid(node, true)) {
                    node.off(event, observe);
                }
            }
            watches.clear();
            roots.clear();
            groups.clear();
        }
        sessions.set(cc, state);
        try {
            if (original?.writable && typeof original.value === "function") {
                Object.defineProperty(factory, "_instantiate", {
                    ...original,
                    value: instantiate,
                });
            }
            if (parent?.writable && typeof parent.value === "function") {
                Object.defineProperty(proto, "setParent", {
                    ...parent,
                    value: setParent,
                });
            }
            cc.director.on(launch, start);
            start(cc.director.getScene());
        }
        catch (error) {
            dispose();
            throw error;
        }
        return dispose;
    }
    /**
     * 查询引擎对象所对应的页面状态
     * @param {Engine} cc 预览引擎
     * @returns {PageState | undefined} 当前会话，尚未建立时为空
     */
    static session(cc) {
        return sessions.get(cc);
    }
    /**
     * 反序列化隔离副本并补全依赖
     * @param {Engine} cc 预览引擎
     * @param {AssetBytes | null | undefined} source 源数据
     * @param {boolean} scene 是否解析场景
     * @returns {Promise<Decoded | null>} 解析完成后返回节点及依赖，不可识别时返回空值
     */
    static async decode(cc, source, scene) {
        if (!source) {
            return null;
        }
        const rows = JSON.parse(new TextDecoder().decode(source.bytes));
        if (!Array.isArray(rows)
            || !PatchAssets.isRecord(rows[0])
            || rows[0].__type__ !== (scene ? "cc.SceneAsset" : "cc.Prefab")) {
            return null;
        }
        let globals;
        if (scene) {
            const reference = rows[0].scene;
            if (!PatchAssets.isRecord(reference)
                || typeof reference.__id__ !== "number"
                || !Number.isSafeInteger(reference.__id__)) {
                return null;
            }
            const root = rows[reference.__id__];
            if (!PatchAssets.isRecord(root) || root.__type__ !== "cc.Scene") {
                return null;
            }
            const offset = PatchAssets.isRecord(root._globals) ? root._globals.__id__ : undefined;
            if (offset !== undefined && typeof offset !== "number") {
                return null;
            }
            root.__type__ = "cc.Node";
            globals = JSON.stringify([root.autoReleaseAssets, rows.slice(offset ?? rows.length)], (key, value) => (key === "__id__" ? 0 : value));
        }
        const details = new cc.deserialize.Details();
        const asset = cc.deserialize(rows, details, {
            /**
             * 拒绝缺失类型的反序列化
             * @param {string} type 序列化类型名
             * @returns {never} 始终抛出类型缺失错误
             */
            reportMissingClass(type) {
                throw new Error("缺少序列化类型 " + type);
            },
        });
        const manager = cc.assetManager;
        const ids = details.uuidList.map((id) => manager.utils.decodeUuid(id));
        const missing = [...new Set(ids.filter((id) => !manager.assets.has(id)))];
        if (missing.length) {
            await new Promise((resolve, reject) => {
                manager.loadAny(missing, (err) => (err ? reject(err) : resolve()));
            });
        }
        const dependencies = new Map();
        for (let i = 0; i < ids.length; ++i) {
            const value = manager.assets.get(ids[i]);
            if (!value
                || value.isDefault
                || !cc.isValid(value, true)) {
                return null;
            }
            dependencies.set(ids[i], value);
            details.uuidObjList[i][details.uuidPropList[i]] = value;
        }
        // 用 Prefab 的公开加载钩子展开场景中的嵌套预制体，不启动第二套场景生命周期
        if (scene && PatchAssets.prefabInfo(asset.scene)?.nestedPrefabInstanceRoots?.length) {
            const wrapper = new cc.Prefab();
            wrapper.data = asset.scene;
            wrapper.onLoaded();
        }
        else if (!scene) {
            asset.onLoaded();
        }
        return {
            node: scene ? asset.scene : asset.data,
            ids: ids,
            dependencies: dependencies,
            globals: globals,
            asset: asset,
        };
    }
    /**
     * 校验引用计数并准备延后提交的依赖调整
     * @param {RuntimeObject} manager 引擎资源管理器
     * @param {string} uuid 资源唯一标识
     * @param {string[]} ids 资源标识集合
     * @returns {(() => void) | null} 引用调整方法，无法安全更新时为空
     */
    static dependencyUpdate(manager, uuid, ids) {
        const table = manager.dependUtil.getDeps(uuid);
        const balance = new Map();
        for (const id of ids) {
            balance.set(id, (balance.get(id) || 0) + 1);
        }
        for (const id of table) {
            balance.set(id, (balance.get(id) || 0) - 1);
        }
        const changes = [...balance].filter(([, count]) => count);
        if (!changes.length) {
            return () => {
            };
        }
        if (manager.dependUtil.getDeps(uuid) !== table || Object.isFrozen(table)) {
            return null;
        }
        const updates = [];
        for (const [id, count] of changes) {
            const asset = manager.assets.get(id);
            if (!asset
                || (count < 0
                    && asset.refCount < -count)) {
                return null;
            }
            updates.push([asset, count]);
        }
        /**
         * 应用已校验的引用差额并替换依赖表
         */
        function commitDependencies() {
            for (const [asset, count] of updates) {
                for (let i = 0; i < count; i++) {
                    asset.addRef();
                }
                for (let i = 0; i > count; i--) {
                    asset.decRef(false);
                }
            }
            table.length = 0;
            for (const id of ids) {
                table.push(id);
            }
        }
        return commitDependencies;
    }
}
