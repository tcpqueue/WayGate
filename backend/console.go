package main

import (
	"context"
	"fmt"
	"net/netip"
	"net/url"
	"os/exec"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Only public preferences are returned. In particular, never export Persist or AuthURL.
type NodePrefs struct {
	RunSSH, RunWebClient, ShieldsUp, ExitNodeAllowLANAccess bool
	RelayServerPort                                         *uint16
	NetfilterMode                                           int
	ExitNodeID, ExitNodeIP, AutoExitNode                    string
}
type ConsoleRequest struct {
	MTU                                                int
	Revision, Action, Server, Exit, Filter, DNS, Relay string
	Routes                                             []string
	Offer, LAN, SSH, Web, Shields, SNAT, Stateful      bool
	Port                                               int
	Backend                                            string
	LowMemory, Boot, Stdout, Stderr                    bool
}

func hasExit(t Tail) bool {
	return slices.Contains(t.Routes, "0.0.0.0/0") || slices.Contains(t.Routes, "::/0")
}
func usingExit(t Tail) bool { return t.ExitNodeID != "" || t.ExitNodeIP != "" || t.AutoExitNode != "" }
func (t Tail) relay() string {
	if t.RelayServerPort == nil {
		return ""
	}
	return strconv.Itoa(int(*t.RelayServerPort))
}
func nodeChanges(s State, q ConsoleRequest) ([]string, error) {
	t := s.TS
	if !t.Running || !t.Ready {
		return nil, fmt.Errorf("请先连接并读取 Tailscale 偏好")
	}
	var args []string
	flag := func(name string, a, b bool) {
		if a != b {
			args = append(args, fmt.Sprintf("--%s=%t", name, b))
		}
	}
	switch q.Action {
	case "routes":
		if len(q.Routes) > 128 {
			return nil, fmt.Errorf("手动路由最多 128 条")
		}
		locked := published(s.Config)
		out := slices.Clone(locked)
		var prefixes []netip.Prefix
		for _, v := range append(slices.Clone(locked), s.Config.Remote...) {
			if p, e := netip.ParsePrefix(v); e == nil {
				prefixes = append(prefixes, p)
			}
		}
		if s.Config.Enabled {
			for _, peer := range s.Config.Peers {
				for _, v := range peer.subnets() {
					if p, e := netip.ParsePrefix(v); e == nil {
						prefixes = append(prefixes, p)
					}
				}
			}
			if p, e := netip.ParsePrefix(s.Config.Address); e == nil {
				prefixes = append(prefixes, p.Masked())
			}
		}
		for _, v := range q.Routes {
			p, e := netip.ParsePrefix(v)
			if e != nil || p != p.Masked() || p.Bits() == 0 || !p.Addr().IsGlobalUnicast() || p.Addr().Is4In6() || p.Overlaps(netip.MustParsePrefix(tailRange)) || p.Overlaps(netip.MustParsePrefix("fd7a:115c:a1e0::/48")) {
				return nil, fmt.Errorf("无效网段或与节点池冲突：%s", v)
			}
			for _, r := range prefixes {
				if p.Overlaps(r) {
					return nil, fmt.Errorf("%s 与 %s 重叠，请核对组网配置", p, r)
				}
			}
			prefixes = append(prefixes, p)
			out = append(out, p.String())
		}
		slices.Sort(out)
		if !slices.Equal(out, noDefault(t.Routes)) {
			args = append(args, "--advertise-routes="+strings.Join(out, ","))
		}
	case "exit":
		if q.Offer && q.Exit != "" {
			return nil, fmt.Errorf("不能同时使用和提供出口")
		}
		if q.Offer && (!t.SNAT || mesh(s.Config) && !s.Service.FW4Managed || !s.Forward) {
			return nil, fmt.Errorf("提供出口需要 IPv4 转发和 SNAT，不能与双向组网并用")
		}
		if q.Exit != "" && !slices.ContainsFunc(t.Devices, func(d Device) bool { return d.ExitNodeOption && d.IP == q.Exit }) {
			return nil, fmt.Errorf("请选择已批准的出口节点")
		}
		flag("advertise-exit-node", hasExit(t), q.Offer)
		if usingExit(t) || q.Exit != "" {
			args = append(args, "--exit-node="+q.Exit, fmt.Sprintf("--exit-node-allow-lan-access=%t", q.Exit != "" && q.LAN))
		}
	case "policy":
		if q.Filter != "on" && q.Filter != "off" && q.Filter != "nodivert" {
			return nil, fmt.Errorf("防火墙模式无效")
		}
		if (q.SNAT != t.SNAT || q.Stateful != t.Stateful) && (mesh(s.Config) || len(published(s.Config)) > 0) {
			return nil, fmt.Errorf("组网策略正在管理 SNAT 与有状态过滤")
		}
		if !q.SNAT && hasExit(t) {
			return nil, fmt.Errorf("请先关闭出口发布")
		}
		if q.Shields && (!t.ShieldsUp && len(published(s.Config)) > 0 || q.SSH || q.Web) {
			return nil, fmt.Errorf("入站隔离与组网、SSH 或 Web 服务冲突")
		}
		if q.Relay != "" {
			n, e := strconv.ParseUint(q.Relay, 10, 16)
			if e != nil || int(n) == s.Service.Port || s.Config.Enabled && int(n) == s.Config.Port {
				return nil, fmt.Errorf("中继 UDP 端口无效或冲突")
			}
		}
		flag("snat-subnet-routes", t.SNAT, q.SNAT)
		flag("stateful-filtering", t.Stateful, q.Stateful)
		flag("ssh", t.RunSSH, q.SSH)
		flag("shields-up", t.ShieldsUp, q.Shields)
		flag("webclient", t.RunWebClient, q.Web)
		if q.Relay != t.relay() {
			args = append(args, "--relay-server-port="+q.Relay)
		}
		if mode(t.NetfilterMode) != q.Filter {
			if mesh(s.Config) {
				return nil, fmt.Errorf("双向组网期间不能切换防火墙模式")
			}
			args = append(args, "--netfilter-mode="+q.Filter)
		}
	default:
		return nil, fmt.Errorf("未知配置")
	}
	return args, nil
}
func mode(i int) string {
	if i == 2 {
		return "on"
	}
	if i == 1 {
		return "nodivert"
	}
	return "off"
}

func loginURL(server string) (string, error) {
	if server == "" {
		server = "https://controlplane.tailscale.com"
	}
	u, e := url.Parse(server)
	if e != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Path != "" && u.Path != "/" || len(server) > 350 {
		return "", fmt.Errorf("控制地址必须是 HTTPS 站点")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 7*time.Second)
	defer cancel()
	out, _ := exec.CommandContext(ctx, "tailscale", "login", "--timeout=4s", "--login-server="+strings.TrimRight(server, "/")).CombinedOutput()
	for _, line := range strings.Split(string(out), "\n") {
		v, err := url.Parse(strings.TrimSpace(line))
		if err == nil && v.Scheme == "https" && v.Hostname() != "" && v.User == nil && (v.Host == u.Host || u.Host == "controlplane.tailscale.com" && v.Host == "login.tailscale.com") {
			return v.String(), nil
		}
	}
	return "", fmt.Errorf("未获取同源授权链接，请检查控制服务器和节点状态")
}

func console(s State, q ConsoleRequest) (any, error) {
	if q.Action == "logs" {
		raw, e := run("logread", "-e", "tailscaled")
		if e != nil {
			return nil, e
		}
		var rows []string
		sensitive := regexp.MustCompile(`(?i)https?://|auth|key|token|password|secret|cookie|tsnet-|bearer`)
		for _, line := range strings.Split(raw, "\n") {
			if line != "" && !sensitive.MatchString(line) {
				rows = append(rows, line[:min(len(line), 420)])
			}
		}
		return map[string]any{"lines": rows[max(0, len(rows)-80):]}, nil
	}
	if s.Revision != q.Revision || s.Block != "" {
		return nil, fmt.Errorf("状态已变化或配置锁定，请刷新")
	}

	var err error
	if s.Service.FW4Managed {
		switch q.Action {
		case "firewall", "unfirewall", "login", "logout", "reauth", "daemon":
			return nil, fmt.Errorf("请先恢复 Tailscale 自动管理")
		case "policy":
			if q.Filter != "off" || !q.SNAT || q.Stateful {
				return nil, fmt.Errorf("请先恢复 Tailscale 自动管理再调整转发策略")
			}
		case "exit":
			if q.Exit != "" {
				return nil, fmt.Errorf("请先恢复自动管理再使用远端出口")
			}
		}
	}
	switch q.Action {
	case "takeover", "release":
		err = switchFW(s, q.Action == "takeover")
	case "routes", "exit", "policy":
		args, e := nodeChanges(s, q)
		if e != nil {
			return nil, e
		}
		if len(args) > 0 {
			_, err = tsCommand(8, "", append([]string{"set"}, args...)...)
		}
	case "login", "logout", "reauth":
		if len(published(s.Config)) > 0 || s.Service.ForwardDNS {
			return nil, fmt.Errorf("请先撤销组网发布和 DNS 转发")
		}
		if q.Action == "logout" {
			_, err = tsCommand(8, "", "logout")
			break
		}
		if q.Action == "reauth" {
			if !s.TS.Running || s.TS.ControlURL == "" {
				return nil, fmt.Errorf("请先连接")
			}
			q.Server = s.TS.ControlURL
		} else if s.TS.Running || s.TS.State == "Stopped" || s.TS.IP != "" {
			return nil, fmt.Errorf("切换账号前请注销")
		}
		if !s.TS.Ready {
			if _, e := run(initTS, "start"); e != nil {
				return nil, e
			}
			time.Sleep(time.Second)
		}
		return loginURL(q.Server)
	case "dns", "daemon", "start", "stop", "restart", "firewall", "unfirewall":
		err = systemChange(s, q)
	default:
		return nil, fmt.Errorf("未知操作")
	}
	logEvent("Tailscale · "+q.Action, err == nil)
	if err != nil {
		return nil, fmt.Errorf("操作失败：%w", err)
	}
	return "ok", nil
}
