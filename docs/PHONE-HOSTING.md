# 手机直接开服（独立 Linux 主机）

手机版和桌面开服中心共用 Blocklink 的开服逻辑及既有 ManagedHost 后端。不需要配对码、桌面端连接、Minecraft 客户端或 Windows 保持开机。服务端在你授权的一台独立的 x86_64 Linux 主机运行；手机锁屏、退出页面都不会停止服务器。

## 部署前置条件（只需配置一次，手机无需操作）

**基岩版运行环境：** Mojang 官方 Linux BDS 支持 x86_64 Ubuntu 22.04 LTS 或更新版本，其他发行版不在官方支持范围内。[官方系统要求](https://www.minecraft.net/en-us/download/server/bedrock)。当前开服能力标识仅检查构建平台和 CPU 架构，不代表已经验证 Linux 发行版或依赖。使用 Docker 时以实际运行 agent/BDS 的容器或运行环境为准，而不是宿主机的发行版。Java 开服不受此 BDS 条件限制。

现有 ManagedHost 已使用独立的管理所有者凭据和 Linux agent 凭据，通过 Cloudflare Worker 转发有限的管理命令。新移动入口复用该通道，不公开 Linux 主机的管理接口、不允许控制客户端或任意 RPC，也不把所有者凭据发送到手机。

部署管理员须先使用现有受控的远程主机注册/部署流程（或现有独立 Linux 托管主机），确认 host ID、所有权、agent 在线、Windows 无需运行。不要为此新开付费主机，也不要接管原有存档。

在现有 Blocklink Cloudflare Worker 上为 /host/*（包括 /host）和 /api/mobile-host/* 配置同一个 Cloudflare Access 应用/受众，策略只允许预期的所有者。配置下列 Worker 环境变量，敏感凭据使用 Worker secrets，不写入仓库、页面、命令行历史、日志或 URL：

- MOBILE_ACCESS_ISSUER: 已配置 Access 团队的 HTTPS issuer。
- MOBILE_ACCESS_AUDIENCE: 该 Access 应用的 AUD。
- MOBILE_OWNER_SUBJECT: 经过 Access 验证并确认确实拥有目标托管主机的用户 subject（不能直接把 Minecraft 玩家帐号当作服务器管理员）。
- MOBILE_HOST_ID: 已注册的独立托管主机 ID。
- MOBILE_HOST_OWNER_TOKEN: 独立主机已有的管理所有者凭据，只有 Worker 可见。

这个预览采用单一所有者/单一主机绑定，防止不同用户之间的主机混用；多租户场景应扩展后端的公共登录和逐个用户/主机授权，不使用共享超级凭据。Worker 无论 Access 是否拦截请求，都独立验证签名、issuer、audience、有效期和已绑定 subject。POST 还要求同源 Origin 和自定义请求头。配置缺失或认证失败时关闭入口且不转发任何命令。普通玩家的邀请链接与这些管理权限完全不同。参考：[Cloudflare Access JWT 验证文档](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)。

## 手机上创建和启动

1. 拿手机打开 https://blocklink.jyang.dev/host/，通过正常的所有者 Access 登录（不配对、不输入任何服务器管理密钥）。
2. 选择官方稳定基岩版或 Java 原版，填写名称、版本（Java）、端口，确认 Minecraft EULA，然后创建。
3. 等待主机任务完成，点击启动；任务仍在执行时禁用并发操作。手机重试同一请求复用命令 ID，防止网络中断导致重复开服。
4. 朋友使用独立 Linux 主机的实际游戏地址与端口加入。基岩版使用 UDP，Java 默认 TCP。手机 API 只是开服管理，不转发游戏流量。需要独立验证主机网络、朋友访问权限和实际客户端加入。
5. 正常停止时会断开在线玩家；关闭手机页面则不会停止主机服务。服务进程启动不代表已可外网加入；基岩版的明确启动日志也不等于网络可达。

## 独立验收（发布前必须全部区分）

- 合法所有者在手机页面创建、启停，其他账号/未登录、伪造签名或不同受众请求均不得获得管理权限。
- 真实 Access 边缘的会话过期：手机 AJAX 请求提供 Cloudflare 推荐的标头，收到 401/403 后提示重新登录；同标签页刷新后保留未确认请求 ID，不自动重新提交，手动重试不产生重复任务。边缘策略仍需部署后验证。[官方 AJAX 说明](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/#ajax)。
- Windows 不运行，Linux agent 仍可接受命令，手机断开页面不终止服务，重复请求不重复创建。
- 第一次真实基岩版验收使用已授权的隔离 Ubuntu 22.04 LTS 或更新的 x86_64 运行环境，记录该运行环境的发行版与版本及服务端启动日志；Fedora 上的 Java 测试不能替代 BDS 验收。
- 基岩版启动等待日志证据，提前退出失败；Java 进程/基岩版日志都不等于可公网加入，使用匹配游戏客户端从另一台设备测试真实 UDP/TCP 加入。
- 未配置真实 Access 应用、已授权的独立主机或真实游戏客户端时，所有测试只在隔离夹具中执行，不宣传为已上线或可真实跨网开服。
