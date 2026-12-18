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
| | 增删简单 UI 节点（无业务脚本、嵌套预制体或指定了 Target 的 Widget） | ⚠️ |
| | 同步预制体实例（保留各实例单独覆盖的属性） | ⚠️ |
| **UI** | Label 文字、颜色、字号 | ✅ |
| | Label 描边、阴影 | ⚠️ |
| | Sprite 贴图、颜色、灰度 | ⚠️ |
| | UITransform 尺寸、锚点 | ⚠️ |
| | Layout 间距、Widget 边距 | ⚠️ |
| | UIOpacity 透明度 | ⚠️ |
| | 新增 Button 节点（无点击事件，Target 留空或指向自身） | ⚠️ |
| | 删除本次预览中新建且没有点击监听的 Button 节点 | ⚠️ |
| | 增删 Button 组件、修改属性或事件绑定 | ❌ |
| | 增删自定义组件、调整组件顺序 | ❌ |
| **动画** | Spine、DragonBones 节点增删及动作、播放参数调整（无挂点，Spine 使用实时模式） | ⚠️ |
| | 增删 Animation 节点（有默认剪辑，无事件和嵌入播放器） | ⚠️ |
| | 增删 ParticleSystem2D 节点（关闭自动移除） | ⚠️ |
| | 单独增删动画、粒子组件 | ❌ |
| | 修改动画、骨骼、粒子源文件 | ❌ |
| **资源** | 替换同尺寸图片（保留原 `.meta`，不使用压缩纹理或多级贴图） | ⚠️ |
| | 修改图片尺寸、裁剪或九宫格 | ❌ |
| | 修改可写的 JSON、TextAsset（JSON 导入后不超过 2 MiB） | ⚠️ |
| | 音频、字体、Shader、材质 | ❌ |
| | 单独修改导入配置（`.meta`） | ❌ |
| **脚本** | 修改 TS、JS 独立普通类中已有的简单同步实例方法 | ⚠️ |
| | 增删或重命名方法、改变参数个数 | ❌ |
| | 构造函数、类字段、生命周期方法 | ❌ |
| | 组件脚本、装饰器、模块依赖 | ❌ |

## 安装步骤

在 Git 项目根目录执行对应版本的命令

- Creator 3.8

    ```sh
    git submodule add -b master https://github.com/ougato/cocos-plugin-preview-reload.git extensions/preview-reload
    ```

> **安装完成后，重启 Cocos Creator 界面**

## 版本管理

### Creator 3.8

- 更新到最新稳定版

    ```sh
    git submodule update --remote -- extensions/preview-reload
    ```

- 切换到指定版本，将 `TAG` 替换为版本标签

    ```sh
    git -C extensions/preview-reload fetch --tags
    git -C extensions/preview-reload switch --detach TAG
    ```

- 拉取项目后，同步团队锁定的版本

    ```sh
    git submodule update --init -- extensions/preview-reload
    ```

## 使用方法

1. 安装或更新插件后，重启 Cocos Creator，关闭旧预览页
2. 打开要调试的场景，选择「浏览器预览」，使用本机地址 `localhost`、`127.0.0.1` 或 `[::1]`
3. 在浏览器中进入要调试的界面，保持预览页打开
4. 修改并保存场景、预制体、资源或脚本，等待 Creator 完成导入或编译

- 支持热加载的修改会保留当前运行状态，脚本方法在下次调用时生效
- 脚本需要整页刷新时，连续保存的改动会在切回预览页后合并刷新一次

## 验证步骤

在预览页打开一个带有 Label 的弹窗，仅修改该 Label 的文字并保存场景或预制体。弹窗保持打开、文字更新且页面没有重新加载，即为热加载成功

## 常见问题

- 保存后没有变化

    确认预览页使用的是本机地址，当前场景或已加载的预制体包含修改的内容。检查 Creator 控制台中的导入或编译错误，修复后重新保存

- 使用自定义预览模板

    支持默认模板和具有可识别插入点的 EJS。静态 `index.html` 覆盖模板或生成目录存在文件冲突时，插件会保留原文件并提示

## 授权说明

[MIT 许可证](LICENSE)
