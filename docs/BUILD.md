# 源码、构建和隔离验证

## 目录

- `backend/` 为 Go 标准库控制程序，编译为无 cgo 的 Linux 可执行文件。rpcd 按请求启动，不另开 HTTP 端口。读取状态、客户端注册、诊断和配置变更由 LuCI 权限控制。
- `web/` 为原生 JavaScript、Shadow DOM 样式和离线演示数据。线上视图不包含模拟后端。Lucide 图标和 TweetNaCl 在构建时嵌入，无运行期 CDN 请求。
- `scripts/` 包含 LuCI 菜单、ACL、构建脚本与 npm 锁文件。`installer/` 为 Windows 及 Linux 安装助手，通过系统 OpenSSH 传输包，使用内嵌的本次构建公钥验签。
- `tests/` 包含测试网络、签名检查、浏览器和负载脚本。测试数据使用一次性凭据。故障注入脚本只应在隔离的测试环境中被调用。

## 构建

在独立的 x86_64 Linux 或 WSL 项目的 Linux 原生目录中执行。环境需有 Bash、Go 1.23 或更新、Node.js 20 或更新、OpenSSL、curl、tar、带非特权 user namespace 的 unshare。实测版本为 Go 1.27.5、Node 24.24.0。自行构建会在 `.tools/key/` 生成独立签名私钥，更新 `installer/verify.pem`，使用自己的信任链。保管好私钥，不要将它打包、上传或提交。原发布包只包含公钥。

```bash
export PATH="$PWD/.tools/go/bin:$PWD/.tools/node/bin:$PATH"
export GOCACHE="$PWD/.cache/go-build" GOPATH="$PWD/.cache/gopath" npm_config_cache="$PWD/.cache/npm"
bash scripts/build.sh
go test -race ./backend
go vet ./backend ./installer
```

构建使用 scripts/vendor 中的 Lucide 0.468.0 图标和 TweetNaCl 1.0.3，并校验 apk-tools-static 3.0.12-r0 摘要。无需通过 npm 获取构建资源。浏览器测试单独使用 npm。若上游轮换归档，可将匹配哈希的文件放入 `.tools/apktools.apk`。输出位于 `dist/apk/`、`dist/WayGate-Setup.exe`、`dist/WayGate-Setup`、`dist/waygate.pub.pem` 和 `dist/WayGate-Demo.html`。仅构建 x86_64 时使用 `CPUS=amd64 bash scripts/build.sh`。Go ARM32 使用 GOARM=5，i386 使用 GO386=softfloat，各 APK 的 arch 仍须精确匹配设备。

## 实验室

请在可销毁的专用 Linux/WSL 环境运行。验证脚本借助 sudo、chroot、mount 和独立网络、PID、挂载命名空间，仍共享宿主内核和部分设备。不要在生产设备或含不可信文件的目录中启动。需要 Linux 内核 WireGuard、TUN、nftables、veth、bridge、IPv6，另需 iproute2、iptables/nftables 工具、wireguard-tools、iputils-ping、jq、OpenSSH、util-linux、procps、浏览器动态库和可用的本地中文字体。测试脚本用 `sudo -n`，请事先在专用实验环境取得适当权限。

从项目根目录运行。准备阶段会下载并校验 x86_64 OpenWrt 25.12.6 rootfs、Headscale v0.29.8、Tailscale 1.106.6 和固定版本依赖，使用 OpenWrt 已签名的软件索引，在隔离根文件系统内预装依赖。依赖清单在 `tests/feed.urls`、`tests/feed.sha256` 和 `tests/index.urls`。若软件源已更新，请用对应发布时的原始索引与包填充 `.tools/feed/`，保留校验。已有 `.tools/clean` 时准备脚本会停止，避免覆盖。

```bash
cp scripts/npm/package*.json .tools/
npm ci --prefix .tools --ignore-scripts --no-audit --no-fund
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.tools/pw"
node .tools/node_modules/playwright-core/cli.js install chromium --only-shell
ln -s "$PLAYWRIGHT_BROWSERS_PATH/chromium_headless_shell-1259" .tools/browser
bash tests/prepare.sh
FONTCONFIG_FILE="$PWD/.tools/fonts.conf" node tests/ui.mjs
bash tests/full.sh off 3 0 console
bash tests/full.sh on 1 0 checks
bash tests/full.sh on 1 0 scale 253
bash tests/full.sh off 5 0 relay
bash tests/full.sh on 1000 0 package
```

浏览器脚本需要 `.tools/browser/chrome-headless-shell-linux64/chrome-headless-shell`。准备过程自动执行一次 `tests/install.sh`，通过本地临时 Dropbear 和 SSH 验证安装。重复安装检查可单独执行 `bash tests/install.sh`。若隔离 rootfs 已安装旧版，可用 `WAYGATE_TEST_UPGRADE=1 bash tests/install.sh` 保留旧包并验证升级。同一个 rootfs 不要并行运行安装与网络测试。

- `checks` 验证静态路由、版本冲突、未提交 UCI、单次 fw4 校验失败恢复及停用清理。
- `scale` 验证批量密钥、路由和回滚。第五个参数为分支数。
- `relay` 临时限制实验客户端的 UDP 数据通道，验证 DERP 路径识别，随后恢复直连测试。首个参数控制两端实验 Tailscale 的 netfilter 模式。
- `package` 通过浏览器使用已安装插件注册，发起探测、生成分支文件和回滚，并核对同一 WireGuard 分支的两个 LAN 与同一 Tailscale 对端的两个子网。第二、三个参数分别为 HTTP 往返次数和每次间隔毫秒。使用临时证书和隔离网络内的初始 LuCI 登录环境。临时策略放开测试端点，只用于验证双向路径，禁止照搬到生产。
- `bash tests/packages.sh` 需要完整 19 个软件包及 `.tools/usr/bin/qemu-{aarch64,arm,i386}-static`。可从发行版已验证的 qemu-user-static 软件包提取。本次用 Ubuntu 8.2.2。脚本验签、检查资源一致性并逐个运行 RPC 方法清单。QEMU 用户态执行无法替代真实内核和驱动验证。

开发时默认验证装入 rootfs 的 APK。重新编译后须重新运行安装检查。仅在非 package 测试中，`WAYGATE_DEV=1` 可将 `work/next2` 和 `dist/waygate.js` 临时绑定到测试根文件系统。所有数据面测试均在命名空间内执行，无需外部 Headscale 账号或真实路由器。
