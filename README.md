[![Version](https://img.shields.io/github/v/tag/ougato/cocos-plugin-preview-reload?label=version&sort=semver)](https://github.com/ougato/cocos-plugin-preview-reload/tags)
[![License](https://img.shields.io/github/license/ougato/cocos-plugin-preview-reload)](LICENSE)
[![Cocos Creator](https://img.shields.io/badge/Cocos_Creator-3.8.0%20%E2%80%93%203.8.8-007ACC)](#版本支持)
[![Stars](https://img.shields.io/github/stars/ougato/cocos-plugin-preview-reload)](https://github.com/ougato/cocos-plugin-preview-reload/stargazers)
[![Forks](https://img.shields.io/github/forks/ougato/cocos-plugin-preview-reload)](https://github.com/ougato/cocos-plugin-preview-reload/forks)
[![Issues](https://img.shields.io/github/issues/ougato/cocos-plugin-preview-reload)](https://github.com/ougato/cocos-plugin-preview-reload/issues)

# 热重载预览

## 功能简介

为 Cocos Creator 的本机浏览器预览提供热加载功能。在编辑器中保存场景、预制体、资源或脚本后，插件会自动将改动同步到预览页面

支持热加载的改动会保留当前游戏界面和运行状态，无需手动刷新或重新进入游戏。需要重新初始化时，插件会自动刷新整个预览页，未保存的进度可能丢失

## 支持范围

### 版本支持

- 3.8.0
- 3.8.1
- 3.8.2
- 3.8.3
- 3.8.4
- 3.8.5
- 3.8.6
- 3.8.7
- 3.8.8

### 支持类型

✅ 热加载　⚠️ 有条件热加载　❌ 自动刷新整页

| 分类 | 修改内容 | 热加载 |
| :--- | :--- | :---: |
| **节点** | 位置、旋转、缩放 | ✅ |
| | 名称、显隐、图层、同级顺序 | ✅ |
| | 新增、删除节点 | ⚠️ |
| | 预制体多实例同步 | ⚠️ |
| **UI** | Label 文字、颜色、字号 | ✅ |
| | Label 描边、阴影 | ⚠️ |
| | Sprite 贴图、颜色、灰度 | ⚠️ |
| | UITransform 尺寸、锚点 | ⚠️ |
| | Layout 间距、Widget 边距 | ⚠️ |
| | UIOpacity 透明度 | ⚠️ |
| | 新增、删除 Button 节点 | ⚠️ |
| | 增删 Button 组件、修改属性或事件绑定 | ❌ |
| | 增删自定义组件、调整组件顺序 | ❌ |
| **动画** | Spine、DragonBones 动作与播放参数 | ⚠️ |
| | 增删 Spine、DragonBones 节点 | ⚠️ |
| | 增删 Animation、ParticleSystem2D 节点 | ⚠️ |
| | 单独增删动画、粒子组件 | ❌ |
| | 修改动画、骨骼、粒子源文件 | ❌ |
| **资源** | 替换同尺寸图片 | ⚠️ |
| | 修改图片尺寸、裁剪或九宫格 | ❌ |
| | 修改 JSON、TextAsset 内容 | ⚠️ |
| | 音频、字体、Shader、材质 | ❌ |
| | 单独修改导入配置（`.meta`） | ❌ |
| **脚本** | 修改 TS、JS 普通方法 | ⚠️ |
| | 增删或重命名方法、改变参数个数 | ❌ |
| | 构造函数、类字段、生命周期方法 | ❌ |
| | 组件脚本、装饰器、模块依赖 | ❌ |

### 热加载条件

| 类型 | 生效条件 |
| :--- | :--- |
| 节点 | 增删简单 UI 节点时，不能包含业务脚本、嵌套预制体或指定了 Target 的 Widget。预制体实例保留单独覆盖的属性 |
| Button | 新增节点不能绑定点击事件，Target 留空或指向自身。仅可删除本次预览中新建且未添加点击监听的按钮 |
| 动画 | Spine 使用实时模式，Spine 和 DragonBones 均不能有挂点。Animation 需有默认剪辑且无事件和嵌入播放器，ParticleSystem2D 需关闭自动移除 |
| 图片 | 保持裁剪区域和九宫格边距不变。压缩纹理和多级贴图会触发整页刷新 |
| 数据 | JSON 和 TextAsset 需可写，JSON 导入后不超过 2 MiB |
| 脚本 | 仅支持独立普通类中已有的简单同步实例方法 |

## 安装步骤

- 在已使用 Git 的 Creator 项目根目录执行

    ```sh
    git submodule add -b master https://github.com/ougato/cocos-plugin-preview-reload.git extensions/preview-reload
    ```

    > **安装完成后，重启 Cocos Creator 界面**

## 版本管理

- 更新到最新稳定版

    ```sh
    git submodule update --remote -- extensions/preview-reload
    ```

- 切换到指定版本，例如 `v1.0.7`

    ```sh
    git -C extensions/preview-reload fetch --tags
    git -C extensions/preview-reload switch --detach v1.0.7
    ```

- 提交子模块指针后，团队成员拉取项目并执行以下命令同步插件

    ```sh
    git submodule update --init -- extensions/preview-reload
    ```

## 使用方法

1. 安装或更新插件后，重启 Cocos Creator，关闭旧预览页
2. 打开要调试的场景，选择「浏览器预览」，使用本机地址 `localhost`、`127.0.0.1` 或 `[::1]`
3. 在浏览器中进入要调试的界面，保持预览页打开
4. 按下表修改并保存，等待 Creator 完成资源导入或脚本编译

| 调试对象 | 操作 | 如何确认生效 |
| --- | --- | --- |
| 当前场景 | 修改已有 Label 的文字，保存场景 | 预览页显示新文字，当前界面保持不变 |
| 预制体 | 打开预制体资源，移动已有节点并保存 | 检查已加载的实例，单独覆盖过位置的实例可能保留原值 |
| 图片 | 覆盖原图，保持尺寸、裁剪和九宫格一致，保留原 `.meta` | 检查使用该图片的 Sprite |
| JSON | 修改已加载的 JSON 文件并保存 | 从原对象重新读取字段，已复制的数值不会自动改变 |
| TS / JS | 修改独立普通类已有的简单同步方法并保存 | 再次触发调用该方法的操作，检查返回值或界面变化 |

### 刷新机制

| 保存场景 | 预览页如何更新 |
| --- | --- |
| 支持热加载的资源 | 导入完成后自动更新，保留当前界面 |
| 支持热加载的脚本方法 | 编译完成后热加载，下次调用时生效 |
| 脚本需要整页刷新，预览页未获得焦点 | 连续保存期间不刷新，切回预览页后合并刷新一次 |
| 脚本需要整页刷新，预览页已获得焦点 | 收到最后一次脚本更新后等待 600 毫秒，再刷新一次 |
| 脚本编译失败 | 保留当前页面，修复并保存后自动继续 |
| 其他不支持热加载的资源 | 导入完成后自动刷新整页 |

在浏览器控制台搜索 `[preview-reload] 自动刷新` 可查看刷新原因

## 验证步骤

在预览页打开一个带有 Label 的弹窗，仅修改该 Label 的文字并保存场景或预制体。弹窗保持打开、文字更新且页面没有重新加载，即为热加载成功

## 常见问题

- 保存后没有变化

    确认预览页使用的是本机地址，当前场景或已加载的预制体包含修改的内容。检查 Creator 控制台中的导入或编译错误，修复后重新保存

- 使用自定义预览模板

    支持默认模板和具有可识别插入点的 EJS。静态 `index.html` 覆盖模板或生成目录存在文件冲突时，插件会保留原文件并提示

## 授权说明

[MIT 许可证](LICENSE)
