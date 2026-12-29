# 手机开服

在 Windows x64 或 Ubuntu x64 的 Blocklink 桌面版打开「开服中心」。选择「连接手机」，复制配对链接，在自己的手机浏览器打开。手机可以创建和启停服务器，无需安装游戏。电脑需要保持开机，Blocklink 后台服务需要保持运行。

链接等同于对这台电脑上所有 Blocklink 游戏服务器的启停权限。不要发到群里。一次只允许一部手机连接，链接有效期 12 小时。要立即撤销，请在电脑点「断开手机」。手机端断开后服务器仍保持原来的运行状态。重新打开原链接即可在有效期内再连接。

## 创建服务器

1. 点「新建服务器」，选基岩版正式版或 Java 原版。填写名称，确认端口和游戏许可。
2. 在电脑的「任务与下载」查看安装进度。安装成功后在列表点「启动」。
3. 在游戏的服务器列表添加主机地址和端口。同一局域网用电脑的局域网 IP。基岩版默认 UDP 19132，同时保留下一端口给 IPv6。Java 默认 TCP 25565。手机配对连接只转发控制消息，不转发游戏数据。

基岩版服务端从 Minecraft 官方站点按需下载，独立存档放在 Blocklink 数据目录的 bedrock 子目录。暂不支持自动升级、Java 模组、基岩跨网中继或在手机本机运行服务端。Windows 桌面可打开已安装的 Minecraft for Windows 的服务器列表。

## 上线前检查

桌面和大厅需要一起升级。使用 /host/ 页面和专用 /api/phone/ 通信路径。配对链接中的片段不会随页面请求发送，载入后从地址栏移除。Cloudflare 转发控制消息，可以接触配对码、服务器名称和状态。手机请求仅允许列出服务器、创建、启动和正常停止。手机不能调用通用 RPC。测试环境请使用隔离的测试世界。

## 无桌面的 Ubuntu x64 主机

解压 Linux 版后进入 Blocklink 目录。如果已经运行新版后台，沿用它的数据目录，不要重复启动。独立主机可以在普通用户下运行下面的命令，保持进程运行。

```sh
chmod +x blocklink-service
./blocklink-service --root "$HOME/blocklink-data"
```

在另一个终端执行以下命令，使用手机打开 https://blocklink.jyang.dev/host/ 并输入返回的 code。不要将输出发给他人。

```sh
./blocklink-service --root "$HOME/blocklink-data" --request phone-enable
```

要查看连接状态，使用 phone-status。要立即撤销授权，使用 phone-disable。重新执行 phone-enable 会更新配对码。
