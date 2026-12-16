export default class Audio {
    // Creator 3.8.7 的音频导入记录可能仍写着上次时长。历史不完整时按需检查已解码的资源
    /**
     * 根据刷新记录校正解码时长
     * @param {Engine} cc 预览引擎
     * @param {Set<string>} ids 资源标识集合
     * @param {boolean} incomplete 是否缺失本轮变更标识
     * @returns {(() => void) | undefined} 恢复原时长方法的回调，未接管时为空
     */
    static observeDuration(cc, ids, incomplete = false) {
        if (!incomplete && !ids.size) {
            return;
        }
        const target = cc.AudioClip?.prototype;
        const original = target && Object.getOwnPropertyDescriptor(target, "getDuration");
        if (!original?.writable || typeof original.value !== "function") {
            return;
        }
        /**
         * 优先取有效的解码时长，其他情况委托原方法
         * @param {RuntimeObject} this 当前引擎实例
         * @param {unknown[]} args 调用参数
         * @returns {number} 音频时长，单位秒
         */
        function getDuration(...args) {
            if (this.uuid
                && (incomplete || ids.has(this.uuid))) {
                const seconds = this._nativeAsset?.duration;
                if (Number.isFinite(seconds) && seconds > 0) {
                    return seconds;
                }
            }
            return Reflect.apply(original.value, this, args);
        }
        Object.defineProperty(target, "getDuration", {
            ...original,
            value: getDuration,
        });
        return () => {
            if (target.getDuration === getDuration) {
                Object.defineProperty(target, "getDuration", original);
            }
        };
    }
}
