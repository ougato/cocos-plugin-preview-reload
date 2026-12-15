export default class Audio {
    // Creator 3.8.7 的音频导入记录可能仍写着上次时长。仅对触发本次刷新的资源使用已解码值
    /**
     * 仅对本轮刷新的音频校正解码时长
     * @param {Engine} cc 预览引擎
     * @param {Set<string>} ids 资源标识集合
     * @returns {(() => void) | undefined} 恢复原时长方法的回调，未接管时为空
     */
    static observeDuration(cc, ids) {
        if (!ids.size) {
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
            if (ids.has(this.uuid)) {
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
