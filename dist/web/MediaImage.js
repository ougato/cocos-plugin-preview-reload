import { WebDefine } from "./WebDefine.js";
import PatchAssets from "./PatchAssets.js";
export default class MediaImage {
    /**
     * 原位替换兼容的纹理与动态图集像素
     * @param {Engine} cc 预览引擎
     * @param {Change} change 本次资源变更
     * @param {RuntimeObject} image 目标图片
     * @param {string} ext 资源扩展名
     * @param {Valid} valid 资源是否仍有效
     * @returns {Promise<boolean>} 完成后返回是否已更新纹理，读取或解码失败时拒绝
     */
    static async replaceImage(cc, change, image, ext, valid) {
        if (!cc.Texture2D
            || image.isCompressed
            || !image.data
            || !change.hash) {
            return false;
        }
        const cache = cc.assetManager.assets;
        const prefix = change.uuid + "@";
        const frames = new Map();
        if (cc.SpriteFrame) {
            cache.forEach((entry, key) => {
                if (key.startsWith(prefix) && entry instanceof cc.SpriteFrame) {
                    frames.set(key, entry);
                }
            });
        }
        const [pixels, ...checks] = await Promise.all([
            MediaImage.decodeImage(cc, change, ext),
            ...Array.from(frames, ([key, frame]) => MediaImage.matchesFrame(cc, frame, key)),
        ]);
        if (!valid()
            || !checks.every(Boolean)
            || !pixels.width
            || !pixels.height
            || image.width !== pixels.width
            || image.height !== pixels.height) {
            return false;
        }
        const textures = new Set();
        const packed = new Set();
        let conflict = false;
        /**
         * 收集关联纹理与已合图的精灵帧，记录缓存冲突
         * @param {RuntimeObject} entry 当前缓存资源
         * @param {string} key 缓存资源标识
         */
        function collectTexture(entry, key) {
            if (entry instanceof cc.Texture2D) {
                if (entry.image === image) {
                    textures.add(entry);
                }
                else if (key.startsWith(prefix) || entry.image?.uuid === change.uuid) {
                    conflict = true;
                }
            }
            else if (cc.SpriteFrame && entry instanceof cc.SpriteFrame) {
                const texture = entry.original?._texture ?? entry.texture;
                if (key.startsWith(prefix)
                    && (frames.get(key) !== entry
                        || texture?.image !== image)) {
                    conflict = true;
                }
                if (texture?.image === image) {
                    textures.add(texture);
                    if (entry.original) {
                        packed.add(entry);
                    }
                }
            }
        }
        cache.forEach(collectTexture);
        if (conflict || !textures.size) {
            return false;
        }
        for (const texture of textures) {
            if (!cc.isValid(texture, true)
                || !texture.getGFXTexture?.()
                || texture.mipmaps?.length !== 1
                || texture.width !== image.width
                || texture.height !== image.height) {
                return false;
            }
        }
        const writes = MediaImage.atlasWrites(cc, textures, image, packed);
        if (!writes || !valid()) {
            return false;
        }
        image.reset(pixels);
        if (image.data !== pixels) {
            return false;
        }
        for (const texture of textures) {
            texture.uploadData(pixels);
        }
        for (const write of writes) {
            write();
        }
        return true;
    }
    // 同尺寸换图也可能改变自动裁剪后的矩形。已有 SpriteFrame 须与最新导入几何一致
    /**
     * 校验精灵帧的裁剪和九宫格信息
     * @param {Engine} cc 预览引擎
     * @param {RuntimeObject} frame 精灵帧
     * @param {string} id 资源标识
     * @returns {Promise<boolean>} 核对后返回几何信息是否一致，读取或解析失败时拒绝
     */
    static async matchesFrame(cc, frame, id) {
        const { bytes } = await PatchAssets.readImport(cc, id);
        const data = JSON.parse(new TextDecoder().decode(bytes));
        if (!PatchAssets.isRecord(data)
            || data.__type__ !== "cc.SpriteFrame"
            || !PatchAssets.isRecord(data.content)) {
            return false;
        }
        const { rect, offset, originalSize, rotated, capInsets } = data.content;
        if (!PatchAssets.isRecord(rect)
            || !PatchAssets.isRecord(offset)
            || !PatchAssets.isRecord(originalSize)
            || !Array.isArray(capInsets)) {
            return false;
        }
        const x = frame.original?._x ?? frame.rect.x;
        const y = frame.original?._y ?? frame.rect.y;
        return (rect.x === x &&
            rect.y === y &&
            rect.width === frame.rect.width &&
            rect.height === frame.rect.height &&
            offset.x === frame.offset.x &&
            offset.y === frame.offset.y &&
            originalSize.width === frame.originalSize.width &&
            originalSize.height === frame.originalSize.height &&
            rotated === frame.rotated &&
            capInsets.length === 4 &&
            capInsets[0] === frame.insetLeft &&
            capInsets[1] === frame.insetTop &&
            capInsets[2] === frame.insetRight &&
            capInsets[3] === frame.insetBottom);
    }
    // 动态图集内同一纹理可能占多个槽位。只覆盖对应区域，禁止重置其他图集或重新分配原纹理
    /**
     * 确认所有图集槽位后生成局部写入操作
     * @param {Engine} cc 预览引擎
     * @param {Set<RuntimeObject>} textures 待更新的纹理
     * @param {RuntimeObject} image 目标图片
     * @param {Set<RuntimeObject>} packed 已进入动态图集的精灵帧
     * @returns {(() => void)[] | null} 局部写入集合，无法安全覆盖时为空
     */
    static atlasWrites(cc, textures, image, packed) {
        const manager = cc.DynamicAtlasManager?.instance ?? cc.dynamicAtlasManager ?? cc.internal?.dynamicAtlasManager;
        if (!manager?.atlasCount) {
            return packed.size ? null : [];
        }
        // 仅在已知 3.8 槽位结构完整时使用。不能证明坐标有效时交给整页刷新
        if (!Array.isArray(manager._atlases) || manager._atlases.length !== manager.atlasCount) {
            return null;
        }
        const writes = [];
        for (const atlas of manager._atlases) {
            if (!atlas._innerTextureInfos) {
                return null;
            }
            for (const texture of textures) {
                const slot = atlas._innerTextureInfos[texture.getId()];
                if (!slot) {
                    continue;
                }
                const { x, y } = slot;
                const target = atlas._texture;
                const pad = manager.textureBleeding ? 1 : 0;
                if (slot.texture !== texture
                    || !target?.getGFXTexture?.()
                    || typeof target.drawTextureAt !== "function"
                    || !Number.isInteger(x)
                    || !Number.isInteger(y)
                    || x < pad
                    || y < pad
                    || target.width < x + image.width + pad
                    || target.height < y + image.height + pad) {
                    return null;
                }
                for (const frame of packed) {
                    if (frame.texture !== target || frame.original._texture !== texture) {
                        continue;
                    }
                    if (frame.rect.x - frame.original._x !== x || frame.rect.y - frame.original._y !== y) {
                        return null;
                    }
                    packed.delete(frame);
                }
                /**
                 * 提交当前图集槽位及其边缘像素
                 */
                function writeSlot() {
                    if (pad) {
                        // 与 Creator 的小图边缘扩展一致，避免双线性采样混入旧颜色
                        if (image.width <= WebDefine.ATLAS_THRESHOLD || image.height <= WebDefine.ATLAS_THRESHOLD) {
                            target.drawTextureAt(image, x - 1, y - 1);
                            target.drawTextureAt(image, x - 1, y + 1);
                            target.drawTextureAt(image, x + 1, y - 1);
                            target.drawTextureAt(image, x + 1, y + 1);
                        }
                        target.drawTextureAt(image, x - 1, y);
                        target.drawTextureAt(image, x + 1, y);
                        target.drawTextureAt(image, x, y - 1);
                        target.drawTextureAt(image, x, y + 1);
                    }
                    target.drawTextureAt(image, x, y);
                }
                writes.push(writeSlot);
            }
        }
        return packed.size ? null : writes;
    }
    /**
     * 校验图片版本并等待浏览器解码
     * @param {Engine} cc 预览引擎
     * @param {Change} change 本次资源变更
     * @param {string} ext 资源扩展名
     * @returns {Promise<HTMLImageElement>} 解码完成后返回图片，校验或解码失败时拒绝
     */
    static async decodeImage(cc, change, ext) {
        const { uuid, hash } = change;
        const { bytes } = await PatchAssets.readImport(cc, uuid, hash, ext);
        const image = new Image();
        const url = URL.createObjectURL(new Blob([bytes]));
        try {
            image.src = url;
            await image.decode();
            return image;
        }
        finally {
            URL.revokeObjectURL(url);
        }
    }
}
