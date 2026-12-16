import { WebDefine } from "./WebDefine.js";
import PatchAssets from "./PatchAssets.js";
const localIds = new WeakMap();
export default class Patch {
    /**
     * 核对全部实例后一次提交局部变更
     * @param {Engine} cc 预览引擎
     * @param {Change} change 本次资源变更
     * @param {Valid} current 任务是否仍为最新
     * @returns {Promise<boolean>} 完成后返回是否已同步场景或预制体，资源读取或应用异常时拒绝
     */
    static async patch(cc, change, current) {
        const { uuid, hash } = change;
        const manager = cc.assetManager;
        const state = PatchAssets.session(cc);
        const scene = cc.director.getScene();
        const isScene = /\.scene$/i.test(change.path);
        if (!state
            || !scene
            || !uuid
            || !current()) {
            return false;
        }
        if (isScene && scene.uuid !== uuid) {
            return false;
        }
        const cached = manager.assets.get(uuid);
        if (!isScene && !state.observesFactory) {
            console.warn("[preview-reload] 无法跟踪预制体实例", change.path);
            return false;
        }
        if (!isScene
            && cached
            && !(cached instanceof cc.Prefab)) {
            return false;
        }
        const before = isScene ? await state.baseline : null;
        const source = await PatchAssets.readImport(cc, uuid, hash);
        if (!current()) {
            return false;
        }
        if (isScene
            && (!before
                || state.scene !== scene
                || before.hash === source.hash)) {
            return false;
        }
        // 只有 preload 或加载尚未结束时，无法证明旧版没有进入文件缓存和待处理队列
        if (!isScene && !cached) {
            console.warn("[preview-reload] 预制体未加载或已释放", change.path);
            return false;
        }
        const [previous, next] = await Promise.all([
            isScene ? PatchAssets.decode(cc, before, true) : { node: cached.data, globals: undefined },
            PatchAssets.decode(cc, source, isScene),
        ]);
        if (!current()
            || cc.director.getScene() !== scene
            || state !== PatchAssets.session(cc)
            || !previous?.node
            || !next?.node
            || previous.globals !== next.globals
            || (!isScene
                && (!state.observesFactory
                    || manager.assets.get(uuid) !== cached))) {
            return false;
        }
        const balance = PatchAssets.dependencyUpdate(manager, uuid, next.ids);
        if (!balance) {
            console.warn("[preview-reload] 依赖引用计数无法安全更新", change.path);
            return false;
        }
        const targets = new Set();
        const containers = new Set();
        if (isScene) {
            targets.add(scene);
        }
        else {
            if (Patch.identity(previous.node) !== Patch.identity(next.node)) {
                return false;
            }
            for (const ref of state.groups.get(uuid) ?? []) {
                const node = ref.deref();
                if (!node || !cc.isValid(node, true)) {
                    state.forget(ref);
                    continue;
                }
                if (PatchAssets.prefabInfo(node)?.asset === cached) {
                    targets.add(node);
                }
                else if (PatchAssets.prefabInfo(node)?.asset?.uuid === uuid) {
                    return false;
                }
            }
            if (!state.indexed()) {
                Patch.findNested(scene, cached, targets);
            }
            manager.assets.forEach((asset) => {
                if (asset instanceof cc.Prefab
                    && asset !== cached
                    && asset.data
                    && Patch.nestedTemplates(state, asset, cached, targets)) {
                    containers.add(asset);
                }
            });
        }
        const plan = [];
        const changes = new Map();
        Patch.difference(cc, previous.node, next.node, changes);
        for (const node of targets) {
            if (!Patch.collect(cc, previous.node, next.node, node, plan, changes)) {
                return false;
            }
        }
        if (!current()
            || (isScene
                && !plan.length)) {
            return false;
        }
        // 等待另一份模板或收集实例时，缓存可能已释放或换成同 UUID 的新对象
        for (const [id, dependency] of next.dependencies) {
            if (manager.assets.get(id) !== dependency
                || dependency.isDefault
                || !cc.isValid(dependency, true)) {
                return false;
            }
        }
        // 读阶段异常可重试。开始写入后任何异常都必须整体恢复，不能拿写了一半的模板当新基线
        try {
            balance();
            if (!isScene) {
                Patch.replaceOwner(next.node, next.asset, cached);
                cached.data = next.node;
                cached.optimizationPolicy = next.asset.optimizationPolicy;
                cached.compileCreateFunction();
            }
            for (const apply of plan) {
                apply();
            }
            for (const owner of containers) {
                state.templates.delete(owner);
                owner.compileCreateFunction();
            }
            if (isScene) {
                state.baseline = Promise.resolve(source);
            }
            return true;
        }
        catch (error) {
            console.warn("[preview-reload] 局部更新未完成", error instanceof Error ? error.message : String(error));
            return false;
        }
    }
    /**
     * 获取不受节点改名和排序影响的文件标识
     * @param {RuntimeObject} value 待检查的值
     * @returns {string} 文件内稳定标识
     */
    static identity(value) {
        return (localIds.get(value) ||
            PatchAssets.prefabInfo(value)?.instance?.fileId ||
            PatchAssets.prefabInfo(value)?.fileId ||
            value.__prefab?.fileId ||
            value.uuid);
    }
    /**
     * 构建唯一标识到对象的索引
     * @param {RuntimeObject[]} list 待处理的对象集合
     * @returns {Map<string, RuntimeObject> | null} 按标识索引的对象，标识冲突时为空
     */
    static index(list) {
        const result = new Map();
        for (const item of list) {
            const id = Patch.identity(item);
            if (!id || result.has(id)) {
                return null;
            }
            result.set(id, item);
        }
        return result;
    }
    /**
     * 比较可序列化值并限制递归深度
     * @param {RuntimeObject} a 左侧属性值
     * @param {RuntimeObject} b 右侧属性值
     * @param {Engine} cc 预览引擎
     * @param {number} depth 当前递归深度
     * @returns {boolean} 比较可序列化值并限制递归深度
     */
    static equal(a, b, cc, depth = 0) {
        if (a === b) {
            return true;
        }
        if (!a
            || !b
            || typeof a !== "object"
            || a.constructor !== b.constructor
            || depth > WebDefine.MAX_PATCH_DEPTH) {
            return false;
        }
        if (a instanceof cc.Asset) {
            return !!a.uuid && a.uuid === b.uuid;
        }
        if (a instanceof cc.Node || a instanceof cc.Component) {
            return !!Patch.identity(a) && Patch.identity(a) === Patch.identity(b);
        }
        if (a instanceof cc.ValueType) {
            return a.equals(b);
        }
        // Creator 实例化会在源数组上留下可枚举的 _iN$t。序列化数组只有长度和索引
        if (Array.isArray(a)) {
            if (a.length !== b.length) {
                return false;
            }
            for (let i = 0; i < a.length; i++) {
                if (!Patch.equal(a[i], b[i], cc, depth + 1)) {
                    return false;
                }
            }
            return true;
        }
        const fields = a.constructor?.__values__;
        if (fields) {
            return fields.every((key) => Patch.equal(a[key], b[key], cc, depth + 1));
        }
        const keys = Object.keys(a).filter((key) => key !== "_iN$t");
        return (keys.length === Object.keys(b).filter((key) => key !== "_iN$t").length &&
            keys.every((key) => Object.hasOwn(b, key) && Patch.equal(a[key], b[key], cc, depth + 1)));
    }
    /**
     * 判断组件是否允许独立调整
     * @param {Engine} cc 预览引擎
     * @param {RuntimeObject} component 目标组件
     * @returns {boolean} 组件是否允许独立调整
     */
    static visual(cc, component) {
        return [
            cc.UITransform,
            cc.Label,
            cc.Sprite,
            cc.Layout,
            cc.Widget,
            cc.UIOpacity,
            cc.LabelOutline,
            cc.LabelShadow,
        ].includes(component.constructor);
    }
    // 骨骼组件只能随独立子树整体实例化，不能套用逐字段创建普通 UI 组件的流程
    /**
     * 检查龙骨组件的资源和绑定条件
     * @param {Engine} cc 预览引擎
     * @param {RuntimeObject} component 目标组件
     * @returns {boolean} 龙骨组件的资源和绑定条件
     */
    static armature(cc, component) {
        const Display = cc.dragonBones?.ArmatureDisplay;
        return (!!Display &&
            component.constructor === Display &&
            !component.sockets?.length &&
            !!component.dragonAsset &&
            !!component.dragonAtlasAsset &&
            !!component.armatureName);
    }
    /**
     * 检查 Spine 资源、挂点及缓存模式
     * @param {Engine} cc 预览引擎
     * @param {RuntimeObject} component 目标组件
     * @returns {boolean} 是否为已配置资源且无挂点的实时 Spine 组件
     */
    static spine(cc, component) {
        return (component.constructor === cc.sp?.Skeleton &&
            !!component.skeletonData &&
            !component.sockets?.length &&
            !component.isAnimationCached());
    }
    // 只允许引擎自行初始化、无外部绑定的完整特效节点。文件替换仍交给资源重载
    /**
     * 判断特效是否能独立重新初始化
     * @param {Engine} cc 预览引擎
     * @param {RuntimeObject} component 目标组件
     * @returns {boolean} 特效是否能独立重新初始化
     */
    static effect(cc, component) {
        if (component.constructor === cc.ParticleSystem2D) {
            return !component.autoRemoveOnFinish && !!(component.file || component.spriteFrame);
        }
        if (component.constructor === cc.Animation) {
            return (component.clips.includes(component.defaultClip) &&
                component.clips.every((clip) => clip && clip.events?.length === 0 && clip.containsAnyEmbeddedPlayer?.() === false));
        }
        return Patch.armature(cc, component) || Patch.spine(cc, component);
    }
    /**
     * 准备兼容的皮肤和动作切换
     * @param {Engine} cc 预览引擎
     * @param {RuntimeObject} fresh 新模板中的组件
     * @param {RuntimeObject} target 更新目标
     * @param {string[]} keys 变更字段
     * @param {Action[]} plan 待提交的操作
     * @returns {boolean} 准备兼容的皮肤和动作切换
     */
    static spinePlayback(cc, fresh, target, keys, plan) {
        if (!Patch.spine(cc, fresh)
            || !Patch.spine(cc, target)
            || fresh.skeletonData !== target.skeletonData) {
            return false;
        }
        for (const key of keys) {
            if (["defaultSkin", "defaultAnimation", "loop"].includes(key)) {
                continue;
            }
            if (!["_timeScale", "_enabled", "_color"].includes(key)
                || !Patch.property(cc, key, fresh[key], target, plan)) {
                return false;
            }
        }
        const skin = keys.includes("defaultSkin");
        const clip = keys.includes("defaultAnimation");
        const repeat = keys.includes("loop");
        if (!skin
            && !clip
            && !repeat) {
            return true;
        }
        const data = fresh.skeletonData.getRuntimeData();
        if (!data
            || (skin
                && !data.findSkin(fresh.defaultSkin))
            || (clip
                && fresh.defaultAnimation
                && !data.findAnimation(fresh.defaultAnimation))) {
            return false;
        }
        /**
         * 在整批校验完成后切换皮肤、动作和循环状态
         */
        function applySpine() {
            if (skin) {
                target.defaultSkin = fresh.defaultSkin;
            }
            if (clip) {
                target.defaultAnimation = fresh.defaultAnimation;
            }
            if (repeat) {
                target.loop = fresh.loop;
            }
            // 模板与尚未挂载的实例由 onLoad 读取默认值，避免提前创建运行时骨架
            if (!target.node.activeInHierarchy && !target._skeleton) {
                return;
            }
            if (skin) {
                target.setSkin(fresh.defaultSkin);
                target.setSlotsToSetupPose();
            }
            if (clip) {
                target.animation = fresh.defaultAnimation;
            }
            else if (repeat && target.animation) {
                target.setAnimation(0, target.animation, target.loop);
            }
        }
        plan.push(applySpine);
        return true;
    }
    /**
     * 准备兼容的龙骨动画切换
     * @param {Engine} cc 预览引擎
     * @param {RuntimeObject} fresh 新模板中的组件
     * @param {RuntimeObject} target 更新目标
     * @param {string[]} keys 变更字段
     * @param {Action[]} plan 待提交的操作
     * @returns {boolean} 准备兼容的龙骨动画切换
     */
    static playback(cc, fresh, target, keys, plan) {
        if (!Patch.armature(cc, fresh) || !Patch.armature(cc, target)) {
            return false;
        }
        const name = keys.includes("_animationName");
        const repeat = keys.includes("playTimes");
        for (const key of keys) {
            if (["_animationName", "_animationIndexValue", "playTimes", "_playTimes"].includes(key)) {
                continue;
            }
            if (!["_timeScale", "_enabled", "_color", "_debugBones"].includes(key)
                || !Patch.property(cc, key, fresh[key], target, plan)) {
                return false;
            }
        }
        if (!name && !repeat) {
            return true;
        }
        const clip = name ? fresh.animationName : target.animationName;
        if (!clip) {
            return false;
        }
        const times = repeat ? fresh.playTimes : target.playTimes;
        plan.push(() => {
            // 未激活的池中实例由首次加载时的引擎生命周期启动
            if (target.armature()) {
                target.playAnimation(clip, times);
            }
            else {
                target.animationName = clip;
                target.playTimes = times;
            }
        });
        return true;
    }
    /**
     * 检查目标字段或其公开设置方法是否可写
     * @param {RuntimeObject} object 目标对象
     * @param {string} key 索引键
     * @returns {boolean} 目标字段或其公开设置方法是否可写
     */
    static writable(object, key) {
        for (let p = object; p; p = Object.getPrototypeOf(p)) {
            const descriptor = Object.getOwnPropertyDescriptor(p, key);
            if (descriptor) {
                return !!descriptor.set || !!descriptor.writable;
            }
        }
        return false;
    }
    /**
     * 将序列化字段映射到引擎公开属性
     * @param {string} key 索引键
     * @param {false | RuntimeObject} layout 布局组件
     * @returns {string} 对应的引擎属性名
     */
    static publicName(key, layout) {
        if (layout && key === "_layoutType") {
            return "type";
        }
        if (layout && key === "_isAlign") {
            return layout.type === layout.constructor.Type?.VERTICAL ? "alignVertical" : "alignHorizontal";
        }
        return WebDefine.ALIASES[key] || key.replace(/^_isAbs/, "isAbsolute").replace(/^_/, "");
    }
    /**
     * 校验属性并延后提交写入
     * @param {Engine} cc 预览引擎
     * @param {string} key 索引键
     * @param {RuntimeObject} value 待检查的值
     * @param {RuntimeObject} target 更新目标
     * @param {Action[]} plan 待提交的操作
     * @param {false | RuntimeObject} layout 布局组件
     * @returns {boolean} 属性并延后提交写入
     */
    static property(cc, key, value, target, plan, layout) {
        const name = Patch.publicName(key, layout);
        if (value
            && typeof value === "object"
            && !(value instanceof cc.Asset)
            && !(value instanceof cc.ValueType)) {
            return false;
        }
        if (!Patch.writable(target, name)
            || (!Patch.visual(cc, target)
                && key !== "_enabled"
                && !key.startsWith("_"))) {
            return false;
        }
        plan.push(() => {
            target[name] = value instanceof cc.ValueType ? value.clone() : value;
        });
        return true;
    }
    /**
     * 计算新旧模板的节点与组件差异
     * @param {Engine} cc 预览引擎
     * @param {RuntimeObject} old 原始模板
     * @param {RuntimeObject} next 修改后的数据
     * @param {Deltas} changes 按模板节点索引的差异
     * @returns {boolean} 计算新旧模板的节点与组件差异
     */
    static difference(cc, old, next, changes) {
        const previous = Patch.index(old.children);
        const updated = Patch.index(next.children);
        const from = Patch.index(old.components);
        const to = Patch.index(next.components);
        if (!previous
            || !updated
            || !from
            || !to) {
            throw new Error("模板标识缺失或重复");
        }
        const retained = [...from.keys()].filter((id) => to.has(id));
        const order = [...to.keys()].filter((id) => from.has(id));
        if (order.some((id, i) => retained[i] !== id)) {
            throw new Error("组件顺序变化需要重新初始化");
        }
        const fields = Object.entries(WebDefine.NODE_FIELDS).filter(([field]) => !Patch.equal(old[field], next[field], cc));
        const components = new Map();
        for (const [id, component] of from) {
            const fresh = to.get(id);
            if (!fresh) {
                continue;
            }
            if (component.constructor !== fresh.constructor) {
                throw new Error("组件类型已更换");
            }
            const keys = fresh.constructor.__values__ || [];
            const changed = keys.filter((key) => !WebDefine.INTERNAL.has(key) && !Patch.equal(component[key], fresh[key], cc));
            if (changed.length) {
                components.set(id, changed);
            }
        }
        const keys = [...updated.keys()];
        const oldKeys = [...previous.keys()];
        const reorder = keys.some((id, i) => id !== oldKeys[i]);
        const componentChange = components.size > 0
            || retained.length !== from.size
            || retained.length !== to.size;
        let changed = fields.length > 0 || componentChange || reorder || previous.size !== updated.size;
        for (const [id, child] of previous) {
            const replacement = updated.get(id);
            if (replacement && Patch.difference(cc, child, replacement, changes)) {
                changed = true;
            }
        }
        if (changed) {
            changes.set(old, {
                fields: fields,
                components: components,
                componentChange: componentChange,
                previous: previous,
                updated: updated,
                from: from,
                to: to,
                reorder: reorder,
                keys: keys,
            });
        }
        return changed;
    }
    /**
     * 检查外层预制体是否覆盖该属性
     * @param {RuntimeObject} root 实例根节点
     * @param {RuntimeObject} target 更新目标
     * @param {string} field 属性名
     * @returns {boolean} 外层预制体是否覆盖该属性
     */
    static overridden(root, target, field) {
        const overrides = PatchAssets.prefabInfo(root)?.instance?.propertyOverrides;
        if (!overrides?.length) {
            return false;
        }
        const id = PatchAssets.prefabInfo(target)?.fileId || Patch.identity(target);
        return overrides.some((override) => override.targetInfo?.localID?.at(-1) === id && override.propertyPath?.[0] === field);
    }
    /**
     * 为实例收集允许的组件增删和属性更新
     * @param {Engine} cc 预览引擎
     * @param {Delta} delta 当前节点差异
     * @param {RuntimeObject} live 运行中的实例
     * @param {Action[]} plan 待提交的操作
     * @param {RuntimeObject} root 实例根节点
     * @returns {boolean} 为实例收集允许的组件增删和属性更新
     */
    static components(cc, delta, live, plan, root) {
        const { from: previous, to: updated } = delta;
        const existing = Patch.index(live.components);
        if (!existing) {
            return false;
        }
        for (const [id, component] of previous) {
            const fresh = updated.get(id);
            const target = existing.get(id);
            if (!fresh) {
                if (!Patch.visual(cc, component)
                    || !target
                    || target.constructor !== component.constructor
                    || component.constructor === cc.UITransform) {
                    return false;
                }
                plan.push(() => target.destroy());
                continue;
            }
            const start = plan.length;
            const keys = delta.components.get(id)?.filter((key) => !Patch.overridden(root, component, key));
            if (!keys?.length) {
                continue;
            }
            if (!target) {
                return false;
            }
            if (cc.Button === component.constructor) {
                return false;
            }
            if (cc.dragonBones?.ArmatureDisplay === component.constructor) {
                if (!target || !Patch.playback(cc, fresh, target, keys, plan)) {
                    return false;
                }
                continue;
            }
            if (cc.sp?.Skeleton === component.constructor) {
                if (!target || !Patch.spinePlayback(cc, fresh, target, keys, plan)) {
                    return false;
                }
                continue;
            }
            for (const key of keys) {
                if (!target
                    || target.constructor !== component.constructor
                    || !Patch.property(cc, key, fresh[key], target, plan, fresh.constructor === cc.Layout && fresh)) {
                    console.warn("[preview-reload] 无法安全写入", live.name, component.constructor.name, key);
                    return false;
                }
            }
            if (start !== plan.length && target.updateAlignment) {
                plan.push(() => target.updateAlignment());
            }
            if (start !== plan.length && target.updateLayout) {
                plan.push(() => target.updateLayout(true));
            }
        }
        for (const [id, fresh] of updated) {
            if (previous.has(id)) {
                continue;
            }
            if (!Patch.visual(cc, fresh)
                || existing.has(id)
                || live.components.some((c) => c.constructor === fresh.constructor)) {
                return false;
            }
            const placeholder = Object.create(fresh.constructor.prototype);
            const entries = [];
            for (const key of fresh.constructor.__values__ || []) {
                if (WebDefine.INTERNAL.has(key)) {
                    continue;
                }
                const value = fresh[key];
                if (value
                    && typeof value === "object"
                    && !(value instanceof cc.Asset)
                    && !(value instanceof cc.ValueType)) {
                    return false;
                }
                const name = Patch.publicName(key, fresh.constructor === cc.Layout && fresh);
                if (Patch.writable(placeholder, name)) {
                    entries.push([name, value]);
                }
                else if (value != null
                    && !["_originalWidth", "_originalHeight", "_lockFlags", "_atlas"].includes(key)) {
                    return false;
                }
            }
            plan.push(() => {
                const added = live.addComponent(fresh.constructor);
                localIds.set(added, id);
                for (const [name, value] of entries) {
                    added[name] = value instanceof cc.ValueType ? value.clone() : value;
                }
            });
        }
        return true;
    }
    /**
     * 原生按钮仅允许整棵子树增删，保留其他节点和业务监听的生命周期
     * @param {Engine} cc 预览引擎
     * @param {RuntimeObject} component 按钮候选组件
     * @param {boolean} removing 是否正在移除运行中的实例
     * @returns {boolean} 是否可独立重建
     */
    static button(cc, component, removing) {
        if (!cc.Button || component.constructor !== cc.Button) {
            return false;
        }
        const node = component.node;
        return !!node
            && (!component.target || component.target === node)
            && component.clickEvents?.length === 0
            && (!removing || (localIds.has(component) && node.hasEventListener?.("click") === false));
    }
    /**
     * 检查子树是否仅含可重建的视觉组件
     * @param {Engine} cc 预览引擎
     * @param {RuntimeObject} node 节点对象
     * @param {boolean} removing 是否正在移除运行中的实例
     * @returns {boolean} 子树是否仅含可重建的视觉组件
     */
    static decoration(cc, node, removing = false) {
        return (!PatchAssets.prefabInfo(node)?.instance &&
            node.components.every((component) => Patch.button(cc, component, removing) ||
                Patch.effect(cc, component) ||
                (Patch.visual(cc, component) && !(cc.Widget && component instanceof cc.Widget && component.target))) &&
            node.children.every((child) => Patch.decoration(cc, child, removing)));
    }
    /**
     * 将新实例映射回模板内的稳定标识
     * @param {RuntimeObject} node 节点对象
     * @param {RuntimeObject} template 模板节点
     * @param {RuntimeObject} root 实例根节点
     */
    static identifyClone(node, template, root) {
        localIds.set(node, Patch.identity(template));
        const info = PatchAssets.prefabInfo(node);
        const asset = PatchAssets.prefabInfo(root)?.asset;
        if (info && asset) {
            info.root = root;
            info.asset = asset;
        }
        node.components.forEach((component, i) => localIds.set(component, Patch.identity(template.components[i])));
        node.children.forEach((child, i) => Patch.identifyClone(child, template.children[i], root));
    }
    /**
     * 在写入前核对目标子树并收集更新操作
     * @param {Engine} cc 预览引擎
     * @param {RuntimeObject} old 原始模板
     * @param {RuntimeObject} next 修改后的数据
     * @param {RuntimeObject | undefined} live 运行中的实例
     * @param {Action[]} plan 待提交的操作
     * @param {Deltas} changes 按模板节点索引的差异
     * @param {RuntimeObject | undefined} root 实例根节点
     * @returns {boolean} 在写入前核对目标子树并收集更新操作
     */
    static collect(cc, old, next, live, plan, changes, root = live) {
        const delta = changes.get(old);
        if (!delta) {
            return true;
        }
        if (!root
            || !live
            || !cc.isValid(live, true)) {
            return false;
        }
        for (const [field, name] of delta.fields) {
            if (Patch.overridden(root, old, field)) {
                continue;
            }
            const value = next[field];
            if (!Patch.writable(live, name)) {
                return false;
            }
            plan.push(() => {
                live[name] = value instanceof cc.ValueType ? value.clone() : value;
            });
        }
        const { previous, updated, keys } = delta;
        if (delta.componentChange && !Patch.components(cc, delta, live, plan, root)) {
            return false;
        }
        if (!previous.size && !updated.size) {
            return true;
        }
        const existing = new Map();
        for (const node of live.children) {
            const id = Patch.identity(node);
            if (!previous.has(id) && !updated.has(id)) {
                continue;
            }
            if (existing.has(id)) {
                return false;
            }
            existing.set(id, node);
        }
        for (const [id, child] of previous) {
            const target = existing.get(id);
            const replacement = updated.get(id);
            if (!replacement) {
                if (!target
                    || !Patch.decoration(cc, child)
                    || !Patch.decoration(cc, target, true)) {
                    return false;
                }
                plan.push(() => {
                    target.removeFromParent();
                    target.destroy();
                });
            }
            else if (!Patch.collect(cc, child, replacement, target, plan, changes, root)) {
                return false;
            }
        }
        for (const [id, child] of updated) {
            if (previous.has(id)) {
                continue;
            }
            if (existing.has(id) || !Patch.decoration(cc, child)) {
                return false;
            }
            plan.push(() => {
                const added = cc.instantiate(child);
                Patch.identifyClone(added, child, root);
                existing.set(id, added);
                live.addChild(added);
            });
        }
        if (delta.reorder) {
            /**
             * 仅重排模板节点，保留运行时新增节点的位置
             */
            const reorder = () => {
                let cursor = 0;
                const sorted = live.children.map((child) => existing.get(Patch.identity(child)) === child ? existing.get(keys[cursor++]) : child);
                if (cursor !== keys.length) {
                    throw new Error("重排期间节点树发生变化");
                }
                sorted.forEach((child, i) => {
                    if (live.children[i] !== child) {
                        child.setSiblingIndex(i);
                    }
                });
            };
            plan.push(reorder);
        }
        return true;
    }
    /**
     * 将隔离副本的资源引用改回缓存资源
     * @param {RuntimeObject} root 实例根节点
     * @param {RuntimeObject} from 原始资源
     * @param {RuntimeObject} to 目标资源
     */
    static replaceOwner(root, from, to) {
        const info = PatchAssets.prefabInfo(root);
        if (info && info.asset === from) {
            info.asset = to;
        }
        for (const child of root.children) {
            Patch.replaceOwner(child, from, to);
        }
    }
    /**
     * 查找场景内引用指定资源的嵌套实例
     * @param {RuntimeObject} node 节点对象
     * @param {RuntimeObject} asset 嵌套资源
     * @param {Set<RuntimeObject>} roots 根实例集合
     * @returns {boolean} 查找场景内引用指定资源的嵌套实例
     */
    static findNested(node, asset, roots) {
        if (PatchAssets.prefabInfo(node)?.asset === asset && PatchAssets.prefabInfo(node)?.root === node) {
            roots.add(node);
            return true;
        }
        let matched = false;
        for (const child of node.children) {
            matched = Patch.findNested(child, asset, roots) || matched;
        }
        return matched;
    }
    // 仅缓存模板内部引用，不持有运行场景。替换 data 或原地更新外层模板后失效
    /**
     * 复用外层模板索引并收集依赖目标
     * @param {PageState} state 页面会话状态
     * @param {RuntimeObject} owner 外层预制体资源
     * @param {RuntimeObject} cached 缓存中的预制体
     * @param {Set<RuntimeObject>} targets 待更新实例集合
     * @returns {boolean} 复用外层模板索引并收集依赖目标
     */
    static nestedTemplates(state, owner, cached, targets) {
        let entry = state.templates.get(owner);
        if (!state.indexed()
            || !entry
            || entry.data !== owner.data) {
            const index = new Map();
            /**
             * 登记节点所属模板和嵌套引用
             * @param {RuntimeObject} node 节点对象
             */
            function visit(node) {
                state.owners.set(node, owner);
                const asset = PatchAssets.prefabInfo(node)?.asset;
                if (asset
                    && asset !== owner
                    && PatchAssets.prefabInfo(node)?.root === node) {
                    if (!index.has(asset)) {
                        index.set(asset, []);
                    }
                    index.get(asset)?.push(node);
                }
                for (const child of node.children) {
                    visit(child);
                }
            }
            visit(owner.data);
            entry = { data: owner.data, index: index };
            state.templates.set(owner, entry);
        }
        const nodes = entry.index.get(cached);
        if (!nodes) {
            return false;
        }
        for (const node of nodes) {
            targets.add(node);
        }
        return true;
    }
}
