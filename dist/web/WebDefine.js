export var WebDefine;
(function (WebDefine) {
    // 可就地更新的 JSON 字节上限
    WebDefine.MAX_JSON_BYTES = 2 * 1024 * 1024;
    // 单批属性更新上限
    WebDefine.MAX_UPDATES = 12000;
    // JSON 递归层数上限
    WebDefine.MAX_JSON_DEPTH = 96;
    // 预制体递归检查上限
    WebDefine.MAX_PATCH_DEPTH = 12;
    // 图集边缘处理的尺寸阈值，单位像素
    WebDefine.ATLAS_THRESHOLD = 8;
    // 启动导入表检查次数
    WebDefine.START_ATTEMPTS = 24;
    // 启动重试初始间隔，单位毫秒
    WebDefine.START_BACKOFF_MS = 500;
    // 启动重试间隔上限，单位毫秒
    WebDefine.MAX_START_BACKOFF_MS = 4000;
    // 启动请求超时，单位毫秒
    WebDefine.START_TIMEOUT_MS = 4000;
    // 合并连续脚本保存的静默时间，单位毫秒
    WebDefine.SCRIPT_QUIET_MS = 600;
    // 脚本请求超时，单位毫秒
    WebDefine.SCRIPT_TIMEOUT_MS = 5000;
    // 资源请求超时，单位毫秒
    WebDefine.ASSET_TIMEOUT_MS = 6000;
    // 可分析的脚本字符上限
    WebDefine.MAX_SOURCE_LENGTH = 256 * 1024;
    // 引擎就绪检查次数
    WebDefine.ENGINE_ATTEMPTS = 240;
    // 引擎快速检查次数
    WebDefine.FAST_ATTEMPTS = 20;
    // 快速检查间隔，单位毫秒
    WebDefine.FAST_MS = 25;
    // 常规检查间隔，单位毫秒
    WebDefine.SLOW_MS = 100;
    // 预览恢复延迟，单位毫秒
    WebDefine.RESTORE_MS = 2000;
    // 更新尝试次数
    WebDefine.UPDATE_ATTEMPTS = 3;
    // 单次更新超时，单位毫秒
    WebDefine.UPDATE_TIMEOUT_MS = 10000;
    // 更新重试间隔基数，单位毫秒
    WebDefine.UPDATE_BACKOFF_MS = 100;
    // 等待更新的资源数量上限
    WebDefine.MAX_PENDING = 256;
    // 长轮询超时，单位毫秒
    WebDefine.POLL_TIMEOUT_MS = 22000;
    // 轮询重试间隔上限，单位毫秒
    WebDefine.MAX_BACKOFF_MS = 8000;
    // 轮询重试间隔基数，单位毫秒
    WebDefine.BACKOFF_MS = 250;
    // 轮询退避指数上限
    WebDefine.MAX_EXPONENT = 5;
    // 同时校验的脚本数量上限
    WebDefine.VERIFY_CONCURRENCY = 3;
    // 支持的图片扩展名
    WebDefine.IMAGES = new Set([".png", ".webp", ".jpg", ".jpeg", ".bmp"]);
    // 需要等待编译的脚本资源
    WebDefine.SCRIPT = /\.[cm]?[jt]s$/i;
    // 本机脚本编译块路径
    WebDefine.CHUNK = /^\/scripting\/x\/chunks\/[\da-f]{2}\/[\da-f]{40}\.js$/;
    // 音频文件扩展名
    WebDefine.AUDIO = /\.(wav|ogg|mp3|m4a|aac|flac)$/i;
    // 跳过的引擎内部字段
    WebDefine.INTERNAL = new Set([
        "node", "__prefab", "_name", "_objFlags", "_id", "__editorExtras__",
    ]);
    // 节点属性映射
    WebDefine.NODE_FIELDS = {
        // 节点名
        _name: "name",
        // 本地坐标
        _lpos: "position",
        // 本地旋转
        _lrot: "rotation",
        // 本地缩放
        _lscale: "scale",
        // 渲染层
        _layer: "layer",
        // 移动性
        _mobility: "mobility",
        // 节点激活状态
        _active: "active",
    };
    // 组件属性映射
    WebDefine.ALIASES = {
        // 系统字体开关
        _isSystemFontUsed: "useSystemFont",
        // 裁剪模式
        _isTrimmedMode: "trim",
        // 文本内容
        _N$string: "string",
        // 灰度开关
        _useGrayscale: "grayscale",
        // 精灵图集
        _atlas: "spriteAtlas",
    };
    // 禁止单独替换的方法
    WebDefine.SPECIAL = new Set([
        "constructor",
        "__proto__",
        "prototype",
        "onLoad",
        "onEnable",
        "onDestroy",
        "onDisable",
        "start",
        "update",
        "lateUpdate",
        "onFocusInEditor",
    ]);
})(WebDefine || (WebDefine = {}));
