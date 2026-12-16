package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

const home = "/etc/waygate"
const store = home + "/state.json"
const last = home + "/last.json"
const pending = home + "/pending.json"
const audit = home + "/history.json"
const netfile = "/etc/config/network"
const fwfile = "/etc/config/firewall"

type Bundle struct {
	Net, FW, Data, Include []byte
	TS                     Tail
}
type Record struct {
	Before  Bundle
	After   string
	TouchTS bool
}

func run(bin string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, bin, args...)
	cmd.WaitDelay = time.Second
	b, err := cmd.Output()
	if err != nil {
		return "", fmt.Errorf("%s 操作失败，请检查依赖和日志", filepath.Base(bin))
	}
	return strings.TrimSpace(string(b)), nil
}
func get(file string) []byte { b, _ := os.ReadFile(file); return b }
func atomic(file string, b []byte) error {
	if b == nil {
		e := os.Remove(file)
		if errors.Is(e, os.ErrNotExist) {
			return nil
		}
		return e
	}
	f, e := os.CreateTemp(filepath.Dir(file), ".waygate-")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	_, e = f.Write(b)
	if e == nil {
		e = f.Sync()
	}
	cerr := f.Close()
	if e != nil {
		return e
	}
	if cerr != nil {
		return cerr
	}
	return os.Rename(f.Name(), file)
}
func logs() []Event { ev := []Event{}; _ = json.Unmarshal(get(audit), &ev); return ev }
func logEvent(text string, ok bool) {
	a := append([]Event{{time.Now().Unix(), text, ok}}, logs()...)
	_ = atomic(audit, encode(a[:min(40, len(a))]))
}

// Prefer the controller's primary assignment. AllowedIPs alone may
// include backup routers, an exit route and the peer's own addresses.
func peerRoutes(own, primary, allowed []string) []PeerRoute {
	seen := map[netip.Prefix]bool{}
	var routes []PeerRoute
	for group, list := range [][]string{primary, allowed} {
		for _, raw := range list {
			p, err := netip.ParsePrefix(raw)
			if err != nil || p.Bits() == 0 || p != p.Masked() || seen[p] {
				continue
			}
			a := p.Addr()
			if !a.IsGlobalUnicast() || a.Is4In6() || (p.IsSingleIP() && slices.Contains(own, a.String())) {
				continue
			}
			if netip.MustParsePrefix(tailRange).Contains(a) || netip.MustParsePrefix("fd7a:115c:a1e0::/48").Contains(a) {
				continue
			}
			seen[p] = true
			routes = append(routes, PeerRoute{p.String(), group == 0})
		}
	}
	slices.SortStableFunc(routes, func(a, b PeerRoute) int {
		if a.Primary != b.Primary {
			if a.Primary {
				return -1
			}
			return 1
		}
		return strings.Compare(a.CIDR, b.CIDR)
	})
	return routes
}

func tail() Tail {
	t := Tail{Devices: []Device{}, State: "不可用", Routes: []string{}}
	var status struct {
		BackendState, Version string
		CurrentTailnet        struct{ Name, MagicDNSSuffix string }
		Peer                  map[string]struct {
			DNSName, LastSeen, ID                   string
			ExitNodeOption, ExitNode                bool
			HostName, OS, CurAddr, Relay            string
			TailscaleIPs, AllowedIPs, PrimaryRoutes []string
			Online, Active                          bool
		}
		Self struct {
			KeyExpiry    string
			HostName     string
			TailscaleIPs []string
		}
	}
	s, err := run("tailscale", "status", "--json")
	if err == nil && json.Unmarshal([]byte(s), &status) == nil {
		t.State = status.BackendState
		t.Version, t.Tailnet, t.Suffix, t.KeyExpiry, t.IPs = status.Version, status.CurrentTailnet.Name, status.CurrentTailnet.MagicDNSSuffix, status.Self.KeyExpiry, status.Self.TailscaleIPs
		for _, n := range status.Peer {
			ip := ""
			for _, v := range n.TailscaleIPs {
				if a, err := netip.ParseAddr(v); err == nil && a.Is4() {
					ip = v
					break
				}
			}
			if ip == "" && len(n.TailscaleIPs) > 0 {
				ip = n.TailscaleIPs[0]
			}
			path := "—"
			if n.Active && n.CurAddr != "" {
				path = "直连"
			} else if n.Active && n.Relay != "" {
				path = "中继"
			}
			t.Devices = append(t.Devices, Device{DNSName: n.DNSName, LastSeen: n.LastSeen, ID: n.ID, Relay: n.Relay, IPs: n.TailscaleIPs, ExitNodeOption: n.ExitNodeOption, ExitNode: n.ExitNode, Name: n.HostName, OS: n.OS, IP: ip, Online: n.Online, Active: n.Active, Path: path, Subnets: peerRoutes(n.TailscaleIPs, n.PrimaryRoutes, n.AllowedIPs)})
			if n.Online {
				t.OnlineCount++
			}
		}
		slices.SortFunc(t.Devices, func(a, b Device) int {
			if a.Online != b.Online {
				if a.Online {
					return -1
				}
				return 1
			}
			return strings.Compare(a.IP, b.IP)
		})
		t.HostCount = len(t.Devices)
		if len(t.Devices) > 256 {
			t.Devices = t.Devices[:256]
		}
		if v, err := run("ip", "link", "show", "dev", "tailscale0"); err == nil {
			m := regexp.MustCompile(`mtu ([0-9]+)`).FindStringSubmatch(v)
			if len(m) > 1 {
				t.MTU, _ = strconv.Atoi(m[1])
			}
		}
		t.Host = status.Self.HostName
		for _, ip := range status.Self.TailscaleIPs {
			if a, e := netip.ParseAddr(ip); e == nil && a.Is4() {
				t.IP = ip
				break
			}
		}
		t.Running = t.State == "Running" && t.IP != ""
	}
	var prefs struct {
		NodePrefs
		ControlURL          string
		RouteAll, CorpDNS   bool
		NoStatefulFiltering *bool
		AdvertiseRoutes     json.RawMessage
		NoSNAT              *bool
	}
	v, e := run("tailscale", "debug", "prefs")
	if e == nil && json.Unmarshal([]byte(v), &prefs) == nil && prefs.NoSNAT != nil && len(prefs.AdvertiseRoutes) > 0 && json.Unmarshal(prefs.AdvertiseRoutes, &t.Routes) == nil {
		t.NodePrefs = prefs.NodePrefs
		t.ControlURL = prefs.ControlURL
		t.Ready = true
		t.Accept = prefs.RouteAll
		t.DNS = prefs.CorpDNS
		t.Stateful = prefs.NoStatefulFiltering != nil && !*prefs.NoStatefulFiltering
		if u, err := url.Parse(prefs.ControlURL); err == nil {
			t.Controller = u.Hostname()
		}
		t.SNAT = !*prefs.NoSNAT
	}
	if t.Routes == nil {
		t.Routes = []string{}
	}
	slices.Sort(t.Routes)
	return t
}
func readBundle() (Bundle, error) {
	var b Bundle
	var e error
	if b.Net, e = os.ReadFile(netfile); e != nil {
		return b, e
	}
	if b.FW, e = os.ReadFile(fwfile); e != nil {
		return b, e
	}
	if b.Data, e = os.ReadFile(store); e != nil && !os.IsNotExist(e) {
		return b, e
	}
	b.Include = get(fwInclude)
	b.TS = tail()
	return b, nil
}
func revision(b Bundle) string {
	return hash([]any{b.Net, b.FW, b.Data, b.Include, b.TS.Routes, b.TS.Ready, b.TS.SNAT, b.TS.Stateful, b.TS.Accept, b.TS.DNS, b.TS.Controller, b.TS.IP, b.TS.Host, b.TS.NodePrefs, b.TS.Suffix, hash(get("/etc/config/tailscale")), hash(get("/etc/config/dhcp")), hash(get(initTS))})
}

var managed = regexp.MustCompile(`^(network|firewall)\.(wgway|wayg_[A-Za-z0-9_]+)(?:\.|=)`)
var zoneLine = regexp.MustCompile(`(?m)^firewall\.[^.=]+\.name='([A-Za-z0-9_]{1,11})'$`)

func inventory(dir string) (string, []string, []string, error) {
	all := ""
	sections, owned := []string{}, []string{}
	for _, name := range []string{"network", "firewall"} {
		data, err := run("uci", "-c", dir, "-t", dir, "show", name)
		if err != nil {
			return "", nil, nil, err
		}
		all += data + "\n"
		for _, l := range strings.Split(data, "\n") {
			if !managed.MatchString(l) {
				continue
			}
			owned = append(owned, l)
			k, _, _ := strings.Cut(l, "=")
			if strings.Count(k, ".") == 1 {
				sections = append(sections, k)
			}
		}
	}
	zones := []string{}
	for _, m := range zoneLine.FindAllStringSubmatch(all, -1) {
		hdr, _, _ := strings.Cut(m[0], ".name=")
		if strings.Contains(all, hdr+"=zone\n") && m[1] != "wgate" {
			zones = append(zones, m[1])
		}
		if m[1] == "wgate" && hdr != "firewall.wayg_zone" {
			return "", nil, nil, fmt.Errorf("防火墙区域 wgate 已被占用")
		}
	}
	if regexp.MustCompile(`(?m)^network\.[^=]+=wireguard_wgway$`).MatchString(all) {
		for _, l := range strings.Split(all, "\n") {
			if strings.HasSuffix(l, "=wireguard_wgway") && !managed.MatchString(l) {
				return "", nil, nil, fmt.Errorf("发现未托管的 wgway 对端")
			}
		}
	}
	stamp := ""
	if len(owned) > 0 {
		stamp = hash(owned)
	}
	return stamp, sections, zones, nil
}
func busy() error {
	return pendingUCI("network", "firewall")
}
func pendingUCI(names ...string) error {
	for _, name := range names {
		s, err := run("uci", "changes", name)
		if err != nil {
			return err
		}
		if s != "" {
			return fmt.Errorf("存在未提交的 UCI 配置，请完成后再试")
		}
		for _, pattern := range []string{"/tmp/run/rpcd/uci-*/", "/tmp/run/uci-*/", "/var/run/uci-*/"} {
			files, _ := filepath.Glob(pattern + name)
			for _, f := range files {
				if len(get(f)) > 0 {
					return fmt.Errorf("LuCI 中有未提交的配置")
				}
			}
		}
	}
	return nil
}
func load() (State, Bundle, error) {
	s := State{Config: Config{Pool: "10.60.0.0/16", Address: "10.60.1.1/24", Port: 51820, MTU: 1280, Remote: []string{}, WAN: "closed", Zone: "wan", Peers: []Peer{}, Static: []Static{}}, Stats: map[string]Stats{}, Events: logs()}
	b, e := readBundle()
	if e != nil {
		return s, b, e
	}
	s.TS = b.TS
	s.Service = serviceStatus()
	s.LAN, s.Addresses = localLAN()
	neigh, _ := run("ip", "neigh", "show")
	s.Neighbors = splitRoutes(neigh)
	if len(s.Neighbors) > 128 {
		s.Neighbors = s.Neighbors[:128]
	}
	s.TS.Accepted = accepted()
	if len(s.LAN) > 0 {
		s.Config.LAN = s.LAN[0]
	}
	s.Revision = revision(b)
	s.Forward = bytes.Equal(bytes.TrimSpace(get("/proc/sys/net/ipv4/ip_forward")), []byte("1"))
	var saved Saved
	if b.Data != nil {
		if json.Unmarshal(b.Data, &saved) != nil {
			return s, b, fmt.Errorf("托管记录无法读取，请检查备份")
		}
		s.Exists = true
		s.Config = saved.Config
		if len(s.Config.Peers) == 0 {
			s.Config.Direct = false
		}
		s.PinnedLAN = saved.PinnedLAN
	}
	s.ManagedRoutes = published(s.Config)
	stamp, _, zones, err := inventory("/etc/config")
	s.Zones = zones
	if err != nil {
		s.Block = err.Error()
	} else if stamp != saved.Stamp {
		s.Block = "托管区段已被外部修改或名称冲突，请先检查 wgway 和 wayg_ 前缀的配置"
	}
	if err = busy(); err != nil {
		s.Block = err.Error()
	}
	if _, err = os.Stat("/etc/init.d/tailscale-settings"); err == nil {
		s.Block = "检测到 Community 配置服务，请先移除该服务以避免覆盖"
	}
	if _, err = os.Stat(pending); err == nil {
		s.Block = "上次变更未完成，请在 SSH 执行 /usr/libexec/rpcd/waygate recover 恢复"
	}
	r, err := run("ip", "-4", "route", "show")
	if err != nil {
		s.Block = "无法读取系统 IPv4 路由"
	}
	s.Routes = splitRoutes(r)
	if len(s.Routes) >= 2048 {
		s.Block = "主路由表超过当前版本容量，暂停写入"
	}
	if s.Exists && s.Block == "" {
		key := saved.DormantKey
		if key == "" {
			key, _ = run("uci", "get", "network.wgway.private_key")
		}
		s.Public = pubkey(key)
		if s.Public == "" {
			s.Block = "WireGuard 密钥缺失"
		}
	}
	if key, err := run("wg", "show", "wgway", "public-key"); err == nil {
		s.Running = key == s.Public && key != ""
		if !s.Running && s.Block == "" {
			s.Block = "wgway 已由其他服务使用"
		}
		h, _ := run("wg", "show", "wgway", "latest-handshakes")
		x, _ := run("wg", "show", "wgway", "transfer")
		s.Stats = stats(h, x)
	}
	var prev Record
	if json.Unmarshal(get(last), &prev) == nil && prev.After == s.Revision && s.Block == "" {
		s.Restore = true
	}
	return s, b, nil
}
func preflight(s State, c Config) (Plan, error) {
	if mesh(c) && s.Service.FW4Managed {
		if !s.Service.AutoFirewall || s.TS.NetfilterMode != 0 || !s.TS.SNAT || s.TS.Stateful || usingExit(s.TS) {
			return Plan{}, fmt.Errorf("接管配置不一致，请检查 fw4 区域、远端出口与转发策略")
		}
	} else if mesh(c) && s.Service.AutoFirewall {
		return Plan{}, fmt.Errorf("请先在 Tailscale 页面选择交给 WayGate 管理")
	}
	if len(published(c)) > 0 && s.TS.ShieldsUp {
		return Plan{}, fmt.Errorf("请先关闭 Tailscale 入站隔离")
	}
	p, e := plan(s, c)
	if e != nil {
		return p, e
	}
	if c.Enabled {
		ports, err := run("wg", "show", "all", "listen-port")
		if err != nil {
			return p, err
		}
		for _, l := range splitRoutes(ports) {
			f := strings.Fields(l)
			if len(f) == 2 && f[0] != "wgway" && f[1] == strconv.Itoa(c.Port) {
				return p, fmt.Errorf("UDP %d 已被 %s 占用", c.Port, f[0])
			}
		}
		if !s.Running || s.Config.Port != c.Port {
			for _, file := range []string{"/proc/net/udp", "/proc/net/udp6"} {
				for _, l := range strings.Split(string(get(file)), "\n") {
					f := strings.Fields(l)
					if len(f) > 1 && strings.HasSuffix(f[1], fmt.Sprintf(":%04X", c.Port)) {
						return p, fmt.Errorf("UDP %d 正在使用", c.Port)
					}
				}
			}
		}
	}
	if len(published(c)) > 0 {
		if _, err := run("ip", "link", "show", "dev", "tailscale0"); err != nil {
			return p, fmt.Errorf("需要内核 TUN 接口 tailscale0")
		}
	}
	if len(c.Static) > 0 {
		v, err := run("ubus", "call", "network.interface.lan", "status")
		var info struct {
			IP []struct {
				Address string
				Mask    int
			} `json:"ipv4-address"`
		}
		if err != nil || json.Unmarshal([]byte(v), &info) != nil {
			return p, fmt.Errorf("无法确认 lan 接口地址")
		}
		for _, st := range c.Static {
			found := false
			a := netip.MustParseAddr(st.Gateway)
			for _, ip := range info.IP {
				x, _ := netip.ParseAddr(ip.Address)
				if x.Is4() && x != a && host(a, netip.PrefixFrom(x, ip.Mask)) {
					found = true
				}
			}
			if !found {
				return p, fmt.Errorf("下一跳 %s 必须为 lan 上的另一台网关", st.Gateway)
			}
		}
	}
	return p, nil
}
