"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReloadDefine = void 0;
var ReloadDefine;
(function (ReloadDefine) {
    // 改名、元数据及其他文件的首次稳定性采样延迟，单位毫秒
    ReloadDefine.FALLBACK_MS = 52;
    // 可校验的原地写入首次采样延迟，单位毫秒
    ReloadDefine.FIRST_SAMPLE_MS = 12;
    // 文件状态二次采样间隔，单位毫秒
    ReloadDefine.VERIFY_MS = 18;
    // 跟踪文件数量上限
    ReloadDefine.MAX_FILES = 256;
    // 允许计算摘要的最大字节数
    ReloadDefine.MAX_HASH_BYTES = 32 * 1024 * 1024;
    // 变更记录容量
    ReloadDefine.HISTORY = 256;
    // 同时等待通知的请求上限
    ReloadDefine.MAX_WAITERS = 64;
    // 心跳间隔，单位毫秒
    ReloadDefine.WAIT_MS = 15000;
    // 同时执行的资源查询上限
    ReloadDefine.MAX_ACTIVE = 8;
    // 查询队列容量
    ReloadDefine.MAX_WAITING = 1024;
    // 普通资源静默期，单位毫秒
    ReloadDefine.QUIET_MS = 18;
    // 重建静默期，单位毫秒
    ReloadDefine.RESET_MS = 120;
    // 连续变更合批上限，单位毫秒
    ReloadDefine.MAX_BURST_MS = 1200;
    // 批次内资源数量上限
    ReloadDefine.MAX_PENDING = 256;
    // 等待脚本编译的最长时间，单位毫秒
    ReloadDefine.COMPILE_TIMEOUT_MS = 10000;
    // 目录监听重试间隔，单位毫秒
    ReloadDefine.WATCH_RETRY_MS = 2000;
    // 资源刷新超时，单位毫秒
    ReloadDefine.REFRESH_TIMEOUT_MS = 10000;
    // 资源查询超时，单位毫秒
    ReloadDefine.QUERY_TIMEOUT_MS = 3000;
    // 并发读取上限
    ReloadDefine.MAX_READS = 4;
    // 已校验结果释放延迟，单位毫秒
    ReloadDefine.RELEASE_MS = 500;
    // 重新调度间隔，单位毫秒
    ReloadDefine.RECHECK_MS = 2000;
    // 脚本和元数据静默期，单位毫秒
    ReloadDefine.SCRIPT_QUIET_MS = 90;
    // Windows 快速编译期间避开索引替换的初始等待，单位毫秒
    ReloadDefine.INDEX_SETTLE_MS = 500;
    // 文件时间戳容差，单位毫秒
    ReloadDefine.MTIME_EPSILON_MS = 0.001;
    // 内联入口等待浏览器接管的超时，单位毫秒
    ReloadDefine.RESTORE_TIMEOUT_MS = 30000;
    // 允许的本机回环地址
    ReloadDefine.LOOPBACK = new Set(["::1", "127.0.0.1", "::ffff:127.0.0.1"]);
    // 可用导入摘要校验的资源扩展名
    ReloadDefine.IN_PLACE = /\.(prefab|scene|json|txt|xml|csv|yaml|md|png|jpe?g|webp|bmp)$/i;
    // 图片资源扩展名
    ReloadDefine.IMAGE = /^\.(?:png|jpe?g|webp|bmp)$/i;
    // 导入为 JSON 的文件扩展名
    ReloadDefine.SERIALIZED = /^\.(?:prefab|scene|json|txt|xml|csv|yaml|tsv|md)$/i;
    // 脚本扩展名
    ReloadDefine.SCRIPT = /\.[cm]?[jt]s$/i;
    // 允许读取的编译块相对路径
    ReloadDefine.CHUNK = /^\.\/chunks\/[\da-f]{2}\/[\da-f]{40}\.js$/i;
    // 资源标识格式
    ReloadDefine.UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
    // 校验整组浏览器文件的生成记录
    ReloadDefine.GENERATION_FILE = ".generated.sha256";
    // 等待导入完成的采样间隔，单位毫秒
    ReloadDefine.SAMPLE_DELAYS = [
        0, 15, 20, 25, 35, 45, 55, 65, 75, 85, 90, 180, 400, 800, 1600, 3000, 4500,
    ];
    // 引入整组摘要前的已知生成文件，入口忽略进程与会话标识
    ReloadDefine.GENERATED_HASHES = {
        // 旧版场景更新
        "Patch.js": "4669f38ce7310ae10cd1fa5caceb9dedd7fd3fa7ee88faa2a18ccc7a82b7d18c",
        // 旧版资源加载
        "PatchAssets.js": "c0248f187d3add92911330f28ebd1dba30a88364ec8d090e5c9c688efd17e004",
        // 旧版预览入口
        "Preview.js": "bf6609738fe3cbacc7e49d1d374a600f12052e27a1d29d0df6471baaced028c6",
        // 旧版同步队列
        "Sync.js": "68545c266705945fdee39d6914ca39f45a608a94a10809a86346c58e8007da1e",
        // 旧版刷新校验
        "Verify.js": "9a802cb132446dbabb25894c9f6530dc6269e500b61519f5dfc46bec3c972b0a",
        // 音频时长校正
        "audio.mjs": "83e390d2c2697c16cfdb5a67dcbe154c84f19810f5b02404a122f6f4258d2a4a",
        // 模板入口
        "entry.ejs": "2182d5d31fbdd4f5bbf91246e993bd663fd5b8f869b8d7c1f9a9c4927a45ba5c",
        // 图片更新
        "media-image.mjs": "400ca606e46bfc5fdea9981780180f7a1e47abdf2c44c0da514da71971ff57cb",
        // 媒体更新
        "media.mjs": "64ffb0a6dec075bfb5ea06c98e6ac22fe3fd9157ffd08eddb91bf57f4dde7e02",
        // 资源加载
        "patch-assets.mjs": "b81237e7782b63a9be7d94c2b93e29b4a9f87f40ca38441df2a08b1d17d85e08",
        // 场景更新
        "patch.mjs": "3081ae30df61456463dba8b7258a47c35cf8c2275b031420a92ed457b59c7381",
        // 预览入口
        "preview.js": "44db5250014359c607bd71d272b78244fcbdd9457f7e06855aa777a121df39d2",
        // 脚本替换
        "script.mjs": "61936606009a47b0011d69be57faf92b8dc16aa25c8e663a6ed8466bb1704868",
        // 启动恢复
        "startup.mjs": "b1208d173be86257310b9dcb8dcb9c1253728a70e7f12e2669e7d14fd5286304",
        // 版本同步
        "sync.mjs": "2b222dd6ffbd81f27e5b88b7663c33a050173b4649a031c40be707428829376c",
        // 刷新校验
        "verify.mjs": "a0225ce474f01f858b7d1bc7eb8f4486bc3428e32352dad995fc3a41a6f61b1d",
    };
})(ReloadDefine || (exports.ReloadDefine = ReloadDefine = {}));
