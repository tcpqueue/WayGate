package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/netip"
	"net/url"
	"os/exec"
	"regexp"
	"slices"
	"strings"
	"time"
)

type ClientOptions struct {
	Revision string `json:"revision"`
	Server   string `json:"server"`
	Key      string `json:"key"`
	Host     string `json:"host"`
	IP       string `json:"ip"`
	Accept   bool   `json:"accept"`
	DNS      bool   `json:"dns"`
	Enable   bool   `json:"enable"`
	Firewall string `json:"firewall"`
}

func (o ClientOptions) validate(join bool) error {
	if !domain.MatchString(o.Host) || len(o.Host) > 63 || strings.Contains(o.Host, ".") {
		return fmt.Errorf("主机名需为单个 DNS 标签，最多 63 个字符")
	}
	if !join {
		return nil
	}
	u, e := url.Parse(o.Server)
	if e != nil || u.Scheme != "https" || u.User != nil || u.Hostname() == "" || u.RawQuery != "" || u.Fragment != "" || u.Path != "" && u.Path != "/" || len(o.Server) > 350 {
		return fmt.Errorf("请使用 HTTPS 控制服务器地址，可含端口")
	}
	if !regexp.MustCompile(`^[a-zA-Z0-9._-]{16,512}$`).MatchString(o.Key) {
		return fmt.Errorf("预授权密钥格式错误")
	}
	if o.Firewall != "on" && o.Firewall != "off" {
		return fmt.Errorf("无效的防火墙模式")
	}
	return nil
}
func tsCommand(timeout int, stdin string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(timeout)*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "tailscale", args...)
	cmd.WaitDelay = time.Second
	if stdin != "" {
		cmd.Stdin = strings.NewReader(stdin)
	}
	out, e := cmd.Output()
	return strings.TrimSpace(string(out)), e
}
func diagnose(s State, q ClientOptions, method string) (any, error) {
	if !s.TS.Running {
		return nil, fmt.Errorf("Tailscale 尚未连接")
	}
	switch method {
	case "ping":
		ip, e := netip.ParseAddr(q.IP)
		if e != nil || ip.Zone() != "" || !slices.ContainsFunc(s.TS.Devices, func(d Device) bool { return d.IP == q.IP }) {
			return nil, fmt.Errorf("只能测试本机可见的 Tailscale 对端")
		}
		o, _ := tsCommand(12, "", "ping", "--timeout=2s", "--c=3", "--until-direct=false", q.IP)
		result := []map[string]string{}
		latency := regexp.MustCompile(` in ([0-9.]+(?:ns|us|µs|ms|s))$`)
		for _, line := range strings.Split(o, "\n") {
			if !strings.HasPrefix(line, "pong from ") {
				continue
			}
			via := "直连"
			if strings.Contains(line, "via DERP(") {
				via = "DERP 中继"
			} else if strings.Contains(strings.ToLower(line), "peer-relay") || strings.Contains(line, "via relay") {
				via = "对端中继"
			} else if !strings.Contains(line, " via ") {
				via = "未知"
			}
			m := latency.FindStringSubmatch(line)
			if len(m) != 2 {
				continue
			}
			result = append(result, map[string]string{"via": via, "latency": m[1]})
		}
		if len(result) == 0 {
			return nil, fmt.Errorf("对端没有响应或结果格式不兼容")
		}
		return result, nil
	case "netcheck":
		raw, e := tsCommand(14, "", "netcheck", "--format=json")
		var report struct {
			UDP, IPv4, IPv6 bool
			PreferredDERP   int
			RegionLatency   map[string]int64
		}
		if e != nil || json.Unmarshal([]byte(raw), &report) != nil {
			return nil, fmt.Errorf("netcheck 未返回有效结果")
		}
		var dm struct {
			Regions map[string]struct{ RegionCode, RegionName string }
		}
		r, _ := tsCommand(3, "", "debug", "derp-map")
		_ = json.Unmarshal([]byte(r), &dm)
		type Region struct {
			ID   string `json:"id"`
			Name string `json:"name"`
			MS   int64  `json:"ms"`
		}
		delays := []Region{}
		for k, d := range report.RegionLatency {
			n := dm.Regions[k].RegionName
			if n == "" {
				n = "DERP " + k
			}
			delays = append(delays, Region{k, n, (d + 500) / 1000})
		}
		slices.SortFunc(delays, func(a, b Region) int { return int(a.MS - b.MS) })
		return map[string]any{"udp": report.UDP, "v4": report.IPv4, "v6": report.IPv6, "preferred": report.PreferredDERP, "regions": delays}, nil
	}
	return nil, fmt.Errorf("未知测试")
}
func client(s State, q ClientOptions, method string) (any, error) {
	if method == "ping" || method == "netcheck" {
		return diagnose(s, q, method)
	}
	if s.Revision != q.Revision || s.Block != "" {
		return nil, fmt.Errorf("配置变化或写入锁定，请刷新检查")
	}
	action := ""
	switch method {
	case "join", "settings":
		if err := q.validate(method == "join"); err != nil {
			return nil, err
		}
		args := []string{"--hostname=" + q.Host, fmt.Sprintf("--accept-dns=%v", q.DNS), fmt.Sprintf("--accept-routes=%v", q.Accept)}
		if method == "join" {
			if s.Service.FW4Managed {
				return nil, fmt.Errorf("请先恢复 Tailscale 自动管理")
			}
			if s.TS.Running || s.TS.IP != "" || s.TS.State == "Stopped" {
				return nil, fmt.Errorf("已有节点身份，不能覆盖注册")
			}
			if _, e := exec.LookPath("tailscale"); e != nil {
				return nil, fmt.Errorf("请先在系统软件包中安装 Tailscale")
			}
			if !s.TS.Ready {
				if _, e := run("/etc/init.d/tailscale", "start"); e != nil {
					return nil, fmt.Errorf("tailscaled 启动失败")
				}
				time.Sleep(900 * time.Millisecond)
				v := tail()
				if v.Running || v.IP != "" || v.State == "Stopped" {
					return nil, fmt.Errorf("存在已注册身份，请刷新")
				}
			}
			args = append([]string{"up", "--timeout=12s", "--login-server=" + strings.TrimRight(q.Server, "/"), "--auth-key=file:/proc/self/fd/0", "--netfilter-mode=" + q.Firewall}, args...)
			// No key in command arguments, UCI, diagnostics or application history.
			if _, e := tsCommand(15, q.Key, args...); e != nil {
				logEvent("入网请求未完成", false)
				return nil, fmt.Errorf("注册未完成，请刷新并检查控制地址、TLS 证书、密钥及现有偏好设置")
			}
			if q.Enable {
				if _, e := run("/etc/init.d/tailscale", "enable"); e != nil {
					return nil, fmt.Errorf("已提交注册，开机启动设置失败，请刷新")
				}
			}
			action = "注册控制服务器"
		} else {
			if !s.TS.Running {
				return nil, fmt.Errorf("Tailscale 尚未连接")
			}
			if q.DNS && s.Service.ForwardDNS {
				return nil, fmt.Errorf("请先关闭 DNS 转发")
			}
			if !q.Accept && mesh(s.Config) && len(s.Config.Remote) > 0 {
				return nil, fmt.Errorf("组网策略仍在使用远端子网")
			}
			if _, e := tsCommand(6, "", append([]string{"set"}, args...)...); e != nil {
				return nil, fmt.Errorf("客户端配置失败")
			}
			action = "更新客户端设置"
		}
	case "resume":
		if s.TS.State != "Stopped" {
			return nil, fmt.Errorf("节点未处于暂停状态")
		}
		if _, e := tsCommand(10, "", "up", "--timeout=8s"); e != nil {
			return nil, fmt.Errorf("恢复连接失败")
		}
		action = "恢复 Tailscale 连接"
	case "pause":
		if s.Service.ForwardDNS {
			return nil, fmt.Errorf("请先关闭 DNS 转发，避免域名解析中断")
		}
		if !s.TS.Running {
			return nil, fmt.Errorf("客户端未连接")
		}
		if _, e := tsCommand(6, "", "down"); e != nil {
			return nil, fmt.Errorf("暂停失败")
		}
		action = "暂停 Tailscale 连接"
	default:
		return nil, fmt.Errorf("未知请求")
	}
	logEvent(action, true)
	return "ok", nil
}
