// Optional Windows installation assistant. All authentication is handled by
// the system OpenSSH client. The package key is used only for this transaction.
package main

import (
	"archive/tar"
	"bufio"
	"bytes"
	"crypto/sha256"
	_ "embed"
	"errors"
	"fmt"
	"net/netip"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

//go:embed verify.pem
var publicKey []byte

//go:embed install.sh
var script string
var archOK = regexp.MustCompile(`^[a-z0-9_-]{2,48}$`)

func archive(apk []byte) (*bytes.Buffer, error) {
	b := new(bytes.Buffer)
	tw := tar.NewWriter(b)
	for _, entry := range []struct {
		name string
		data []byte
	}{{"waygate.pem", publicKey}, {"waygate.apk", apk}} {
		if e := tw.WriteHeader(&tar.Header{Name: entry.name, Size: int64(len(entry.data)), Mode: 0600}); e != nil {
			return nil, e
		}
		if _, e := tw.Write(entry.data); e != nil {
			return nil, e
		}
	}
	return b, tw.Close()
}
func install(reader *bufio.Reader) error {
	ask := func(s string) string {
		fmt.Print(s + "  ")
		line, _ := reader.ReadString('\n')
		return strings.TrimSpace(line)
	}
	fmt.Println("WayGate   /   OpenWrt 25.12    ·    APK 安装助手")
	fmt.Println("通过系统 SSH 登录旁路机。首次连接请核对主机指纹。")
	host, e := netip.ParseAddr(ask("旁路机管理 IP"))
	if e != nil || host.Zone() != "" || host.IsUnspecified() || host.IsMulticast() {
		return errors.New("请填写独立的 IPv4 或 IPv6 地址")
	}
	port := ask("SSH 端口 [22]")
	if port == "" {
		port = "22"
	}
	n, e := strconv.Atoi(port)
	if e != nil || n < 1 || n > 65535 {
		return errors.New("无效端口")
	}
	shell := func(s string) *exec.Cmd {
		return exec.Command("ssh", "-T", "-o", "ConnectTimeout=10", "-o", "ClearAllForwardings=yes", "-o", "ForwardAgent=no", "-p", strconv.Itoa(n), "root@"+host.String(), s)
	}
	query := shell("test -x /usr/bin/apk && cat /etc/apk/arch")
	query.Stderr = os.Stderr
	raw, e := query.Output()
	if e != nil {
		return errors.New("无法读取架构，请确认 SSH、root 权限和 APK 固件")
	}
	arch := strings.TrimSpace(string(raw))
	if !archOK.MatchString(arch) {
		return errors.New("未知设备架构")
	}
	exe, e := os.Executable()
	if e != nil {
		return e
	}
	filename := "luci-app-waygate-0.3.0-r1-" + arch + ".apk"
	data, e := os.ReadFile(filepath.Join(filepath.Dir(exe), "apk", filename))
	if e != nil {
		return fmt.Errorf("未找到 %s，请先完整解压安装包", filename)
	}
	fmt.Println("设备架构  " + arch)
	fmt.Printf("包校验值  %x\n", sha256.Sum256(data))
	fmt.Println("将安装依赖和 WayGate，刷新 LuCI。不会应用任何组网配置。")
	if ask("确认安装？输入 YES 继续") != "YES" {
		return errors.New("已取消")
	}
	body, e := archive(data)
	if e != nil {
		return e
	}
	// Use an archive on stdin. Never interpolate user input into the remote script.
	run := shell(script)
	run.Stdin = body
	run.Stdout = os.Stdout
	run.Stderr = os.Stderr
	if e = run.Run(); e != nil {
		return fmt.Errorf("安装未完成，请查看上方 APK 或 SSH 提示。%v", e)
	}
	fmt.Println("安装完成。重新登录 LuCI，选择 网络 → WayGate。")
	return nil
}
func main() {
	r := bufio.NewReader(os.Stdin)
	e := install(r)
	if e != nil {
		fmt.Fprintln(os.Stderr, e)
	}
	fmt.Print("按回车退出。")
	_, _ = r.ReadString('\n')
	if e != nil {
		os.Exit(1)
	}
}
