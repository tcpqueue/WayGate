![WayGate · OpenWrt / LuCI](docs/images/waygate.svg)

<p align="center"><strong>OpenWrt 旁路组网控制台</strong>　·　0.3.0-r4　·　Go + LuCI JavaScript</p>
<p align="center">
  <a href="README.zh-CN.md">部署指南</a>　·　
  <a href="docs/BUILD.md">构建与复现</a>　·　
  <a href="docs/TEST-REPORT.md">验证报告</a>　·　
  <a href="docs/images/dashboard.png">完整控制台</a>　·　
  <a href="docs/images/mobile.png">移动端</a>
</p>

WayGate 让接入 Headscale 的终端通过 OpenWrt 旁路机访问 WireGuard 分支。保留现有主网关，在 LuCI 里完成节点注册、子网发布、分支配置下发与链路诊断。

![拓扑示例，16 台 Tailscale 对端和 3 个 WireGuard 分支。上海分部连接两个 LAN](docs/images/topology.png)

### 从一台终端找到分支服务器

以图中的上海分部为例，Workstation 访问 `10.60.2.2` 时，流量经过以下节点。

| 起点 | OpenWrt 旁路机 | WireGuard 分支 | 目的地 |
| --- | --- | --- | --- |
| Workstation · `100.64.0.2` | GW-Core-01 · `100.64.0.1` ↔ `10.60.1.1` | 上海分部 · `10.60.1.2` | 业务服务器 · `10.60.2.2` |

图中虚线表示 Headscale 的控制关系。蓝色和绿色实线分别标出 Tailscale 设备背后的子网与 WireGuard 分支路径。点击上海分部的子网，可同时核对 `10.60.2.0/24` 和 `10.60.22.0/24`。

旁路机固定在圆环右侧。Tailscale 对端每页 5 台，WireGuard 分支每页 3 个。点击放大镜，[按名称、地址或子网定位设备](docs/images/finder.png)，页面会跳到目标所在页。截图使用演示数据，实机仅显示本机可见的对端。

## 选择互通方式

| 模式 | 适用场景 | 路由要求 |
| --- | --- | --- |
| 单向接入 · 默认 SNAT | 总部终端访问分支服务 | 分支服务器看到中心隧道地址 |
| 全网互通 · 中心转发 | 总部、分支和 Tailscale 端点双向互访 | 站点网关配置回程，分支间经中心 |
| Full Mesh · 分支直连 | 分支间有可达端点，需要就近传输 | 各分支两两连接，成员变更后更新相关配置 |

双向模式会关闭本机 Tailscale 子网 SNAT 和有状态过滤，影响全部发布路由。分支直连时，Tailscale 与分支之间仍经旁路机。部署前请核对访问策略、回程与现场防火墙。

## 在 LuCI 中开通

1. **注册旁路机**　在「网络 → WayGate → Tailscale」填写 Headscale HTTPS 地址、短期预授权密钥和主机名，设置接收路由、DNS 和开机行为。
2. **接入分支**　设置 WireGuard 监听端口、入口区域及公网地址。公网可通过 IPv6 接入，隧道内使用 IPv4。为每个分支填写一个或多个 LAN，浏览器可生成密钥并下载对端配置。
3. **核对路由**　预览变更并应用，在 Headscale [审批子网路由](https://headscale.net/stable/ref/routes/)。从「系统路由」导出回程清单，按需在上游网关配置下一跳。
4. **验证路径**　使用 Ping 区分直连与 DERP，结合中继延迟、邻居、握手和收发计数定位问题。变更记录支持恢复上一版托管配置。

业务池可选空闲的 `10.X.0.0/16`。例如将 `10.60.0.0/16` 汇总指向旁路机，向 Headscale 逐条发布实际 LAN。节点 IPv4 地址由 Headscale 在 `100.64.0.0/10` 内分配。需要从 LAN 访问节点时，另行规划节点路由。详见[地址和回程](README.zh-CN.md#地址和回程)。

## 从源码构建

仓库提供源码、文档和测试。仅体验界面时，使用 Node.js 20 或更新版本生成单文件离线演示。演示不会连接路由器。

```bash
git clone https://github.com/tcpqueue/WayGate.git ~/project/waygate
cd ~/project/waygate
node scripts/web.mjs
# 在浏览器打开 dist/WayGate-Demo.html
```

构建 APK 需 x86_64 Linux、Go 1.23 或更新版本、Node.js、OpenSSL、curl、tar 和支持非特权用户命名空间的 unshare。

```bash
bash scripts/build.sh
go test -race ./backend
go vet ./backend ./installer
```

产物位于 `dist/`。首次构建在本地生成签名密钥，安装助手嵌入同一公钥。请单独保管私钥。详见[构建说明](docs/BUILD.md)。

## Tailscale 节点管理

0.3.0 在「网络 → WayGate → Tailscale」中加入独立的节点管理。可以只使用 Tailscale，也可以继续使用原有的 WireGuard 分支和双向组网。依赖底层 `tailscale` 软件包，无需安装其他管理面板。

- 通过浏览器授权或预授权密钥注册，查看 Tailnet、节点地址、密钥有效期、设备链路和日志。
- 发布 IPv4 / IPv6 子网、选择或提供出口节点，配置 DNS、访问策略、Peer Relay 和服务启动参数。
- 分开管理手动路由和托管分支，拒绝冲突的网段、出口和 SNAT 变更。具体限制见[节点管理指南](README.zh-CN.md#节点管理)。

## 验证范围

| 环境 | 已验证 |
| --- | --- |
| OpenWrt 25.12.6 x86_64 用户空间 · Headscale 0.29.8 | LuCI 注册、IPv6 WireGuard、双分支多子网、12 个方向互通、直连与中继、配置回滚 |
| 隔离链路 | 1,000 次 HTTP 双向数据校验，IPv4 DF 报文在 1280 字节边界的行为 |
| ARM / ARM64 / x86 / x86_64 | 19 个 APK 验签、资源核对与程序入口检查 |
| 规模测试 | 253 个分支的配置加载与回滚，拓扑界面覆盖 0 至 256 个对端的抽样场景 |

测试共享 WSL2 内核，活跃数据面使用两个 WireGuard 分支。ARM 实机、iStoreOS、实体上游防火墙与持续负载仍需现场验收。[查看测试条件和限制](docs/TEST-REPORT.md) · [结果摘录](docs/evidence.txt)
