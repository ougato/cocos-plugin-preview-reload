[![Version](https://img.shields.io/github/v/tag/ougato/cocos-plugin-preview-reload?label=version&sort=semver)](https://github.com/ougato/cocos-plugin-preview-reload/tags)
[![License](https://img.shields.io/github/license/ougato/cocos-plugin-preview-reload)](LICENSE)
[![Cocos Creator](https://img.shields.io/badge/Cocos_Creator-3.8.0%20%E2%80%93%203.8.8-007ACC)](#版本支持)
[![Stars](https://img.shields.io/github/stars/ougato/cocos-plugin-preview-reload)](https://github.com/ougato/cocos-plugin-preview-reload/stargazers)
[![Forks](https://img.shields.io/github/forks/ougato/cocos-plugin-preview-reload)](https://github.com/ougato/cocos-plugin-preview-reload/forks)
[![Issues](https://img.shields.io/github/issues/ougato/cocos-plugin-preview-reload)](https://github.com/ougato/cocos-plugin-preview-reload/issues)

# 热重载

## 功能简介

在 Cocos Creator 中开启本机浏览器预览后，修改场景或预制体并在编辑器中保存，浏览器会自动更新画面，无需手动刷新页面或重新启动预览

例如，游戏运行到背包界面时，在编辑器中调整按钮位置或修改文字，保存后就能在当前界面看到效果，无需重新进入游戏

插件也支持图片、JSON 和部分脚本方法的热更新。需要重新初始化时，浏览器会自动刷新页面，未保存的进度可能丢失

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

| 修改内容 | 预期结果 |
| --- | --- |
| 当前场景或已加载预制体的文字、位置、颜色、简单节点结构 | 按稳定标识更新对应节点和实例，保留未编辑的运行值 |
| 已加载 Prefab 或当前场景中，独立龙骨节点引用已有骨架与图集，无挂点及业务脚本 | 子树整体新增或删除、改位置、显隐、播放速度与切换有效动作可局部更新。换骨架、改绑定、在原节点增删骨骼组件仍可能刷新 |
| 独立实时 Spine 节点，无挂点、缓存模式或业务脚本 | 可增删节点、显隐、移动、切换有效皮肤和动作、修改速度与循环。更换骨架资源、绑定或增删原节点上的骨骼组件仍可能刷新 |
| 独立 ParticleSystem2D、Animation 节点 | 支持整棵子树增删。粒子须有文件或图片且不自动移除。动画须有默认剪辑，所有剪辑无事件、无嵌入播放器 |
| 同尺寸 PNG、JPG、JPEG、WebP、BMP 且裁剪、九宫格等信息兼容 | 复用资源对象，更新纹理及动态图集原位置 |
| 可写 JSON、TextAsset（实测 TXT、XML、CSV、MD、YAML） | 更新资源内容，尽量保留 JSON 对象引用。业务已复制的值不会重算 |
| 独立普通类的简单同步方法 | 兼容时替换原型方法，旧实例的下一次方法调用生效 |
| 构造器、装饰器、组件生命周期、复杂依赖、音频、字体、骨骼源文件、动画剪辑文件、粒子源文件、材质、Shader 等 | 自动刷新整个页面，可能丢失未持久化的运行进度 |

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

1. 在 Creator 中打开场景，选择浏览器预览。安装或更新插件后重新打开预览页
2. 使用本机 HTTP 地址，支持 `localhost`、`127.0.0.1` 和 `[::1]`
3. 保持预览页打开，按以下方式修改并保存资源

### 场景与预制体

在层级管理器中选中已有节点，修改 Label 文字或节点位置并保存。当前场景和已加载的预制体实例会同步更新，未修改的运行值会保留

### 图片与数据

用尺寸和裁剪信息一致的图片覆盖原图，保留 `.meta`，检查 Sprite 显示效果。修改 JSON 后，持有原对象的代码可读取新值，已复制的数值需要重新读取

### 脚本与刷新

修改独立普通类已有方法的返回值，保存后再次调用该方法。更改构造器、装饰器或依赖关系时，插件会刷新整个页面，未保存的运行进度可能丢失

## 验证步骤

打开包含 Label 的场景预览，将文字改为 `Hello` 并保存。浏览器中的文字应自动更新，页面不重新加载

## 常见问题

- 保存后没有变化

    检查 Creator 是否已完成导入、脚本是否编译成功，在控制台查看 `[preview-reload]` 提示

- 使用自定义预览模板

    支持默认模板和具有可识别插入点的 EJS。静态 `index.html` 覆盖模板或生成目录存在文件冲突时，插件会保留原文件并提示

## 授权说明

[MIT 许可证](LICENSE)
