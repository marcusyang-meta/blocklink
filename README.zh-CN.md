# Blocklink

**把时间留给冒险。** 轻量的 Minecraft Java 版启动器，基于 Tauri + Rust + React，不需要 Electron 或 Node 运行时。

[English](README.md) · [官网](https://blocklink.jyang.dev/) · [下载](https://github.com/marcusyang-meta/blocklink/releases) · [反馈问题](https://github.com/marcusyang-meta/blocklink/issues/new/choose)

![Blocklink 实际界面](lobby/public/assets/launcher-zh-CN.webp)

## 可以做什么

- 自动准备 Minecraft、Java 和 Fabric / NeoForge / Forge / Quilt，分别管理不同游戏。
- 按分类、游戏版本和 Loader 浏览 Modrinth 模组与整合包，导入 .mrpack 或 HMCL / PCL 导出的完整 MCBBS ZIP。
- 相同模组下载一份、多个游戏复用，配置与存档独立。
- 管理模组分类、光影、兼容方案和恢复快照。
- 迁移原有游戏和存档，备份世界，或把世界部署为本机服务器。
- 在自己的电脑上开服，通过邀请与使用 Blocklink 的朋友联机，加入前同步服务器发布的模组。
- 简体中文 / English 即时切换，记住语言选择。

开发版还支持自动查找已有游戏、收藏服务器和使用邀请码联机。已发布的版本可能尚未包含这些功能，操作步骤见[使用指南](docs/GETTING-STARTED.zh-CN.md)。

## 下载与使用

前往 [GitHub Releases](https://github.com/marcusyang-meta/blocklink/releases) 或 [官网](https://blocklink.jyang.dev/#download)。Windows 完整 ZIP 解压后直接运行 Blocklink.exe，需要 Windows 10/11 x64 与系统 WebView2。

选择玩家档案，创建游戏或安装整合包，然后点击「开始游戏」。所需文件会自动下载。更多步骤见 [使用指南](docs/GETTING-STARTED.zh-CN.md)。重要世界请保留独立备份。

合并版可以从玩家菜单选择微软账户或离线游玩。微软模式会联网检查 Java 版授权和游戏档案，仍需实号验证完整登录。离线模式可玩已安装的游戏，不能加入要求正版验证的服务器。请沿用原来的本地玩家名以保留角色身份。开发版默认可用 Modrinth。只有后台配置了 CurseForge 密钥（`BLOCKLINK_CURSEFORGE_API_KEY`）才会显示该来源，部分作品限制第三方下载。

## 平台状态

Windows 版本已在本地测试。Linux x64、Apple Silicon 与 Intel Mac 均已通过原生构建和后台启动测试，提供预览下载。Mac/Linux 的游戏窗口、声音、输入和光影仍待实机验收。请以各 Release 的实际附件与说明为准，详见 [平台说明](PLATFORMS.zh-CN.md)。

## 开发与构建

安装 Rust stable、Node 24、pnpm 11，以及对应系统的 [Tauri 开发依赖](https://v2.tauri.app/start/prerequisites/)。

```sh
cd desktop
pnpm install --frozen-lockfile
pnpm build
node --test test/i18n.test.mjs
pnpm tauri build
```

在仓库根目录运行 `cargo test --workspace --locked`。桌面构建流程会生成四个平台的原生包和免安装归档；Cloudflare 大厅独立构建部署。源码仓库不包含官网下载的 EXE 和 ZIP；部署官网前需要将经过验证的发行文件放入 lobby/public/downloads/。

## 文档与反馈

[更新记录](CHANGELOG.zh-CN.md) · [整合包](MODPACKS.zh-CN.md) · [世界与服务器](WORLDS.zh-CN.md) · [联机](NETWORK.zh-CN.md) · [部署大厅](lobby/README.md) · [多语言](desktop/I18N.md) · [验收状态](VALIDATION.zh-CN.md)

欢迎在 [Issues](https://github.com/marcusyang-meta/blocklink/issues) 提交问题和想法，开发贡献见 [CONTRIBUTING.md](CONTRIBUTING.zh-CN.md)。请不要在公开反馈中附带令牌或私人邀请。

## 许可

MIT，第三方许可见 desktop/src-tauri/notices/。源码仓库不附带 Minecraft、Java 或模组二进制文件。Blocklink 是独立第三方项目，与 Mojang / Microsoft 没有隶属、赞助或背书关系。

远程主机管理开发预览见 [远程 Linux 主机](docs/MANAGED-HOSTS.zh-CN.md)。需要配套无界面服务附件和大厅管理接口，尚待真实主机部署验收。
