package main

import (
	"crypto/ecdh"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/netip"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

type Peer struct {
	Endpoint string   `json:"endpoint,omitempty"`
	Name     string   `json:"name"`
	IP       string   `json:"ip"`
	CIDR     string   `json:"cidr"`
	Extra    []string `json:"extra,omitempty"`
	Key      string   `json:"key"`
	Publish  bool     `json:"publish"`
}

func (p Peer) subnets() []string { return append([]string{p.CIDR}, p.Extra...) }

type Static struct {
	CIDR    string `json:"cidr"`
	Gateway string `json:"gateway"`
}
type Config struct {
	Pool     string   `json:"pool"`
	Summary  bool     `json:"summary"`
	Mesh     bool     `json:"mesh"`
	Direct   bool     `json:"direct,omitempty"`
	LAN      string   `json:"lan"`
	Remote   []string `json:"remote"`
	Enabled  bool     `json:"enabled"`
	Address  string   `json:"address"`
	Port     int      `json:"port"`
	Endpoint string   `json:"endpoint"`
	MTU      int      `json:"mtu"`
	Zone     string   `json:"zone"`
	WAN      string   `json:"wan"`
	Peers    []Peer   `json:"peers"`
	Static   []Static `json:"static"`
}
type Saved struct {
	PinnedLAN  string `json:",omitempty"`
	DormantKey string `json:",omitempty"`
	Original   *Policy
	Config     Config
	Stamp      string
}
type PeerRoute struct {
	CIDR    string `json:"cidr"`
	Primary bool   `json:"primary"`
}

type Device struct {
	DNSName, LastSeen, Relay, ID string
	IPs                          []string
	ExitNodeOption, ExitNode     bool
	Subnets                      []PeerRoute `json:"subnets,omitempty"`
	Name                         string      `json:"name"`
	OS                           string      `json:"os"`
	IP                           string      `json:"ip"`
	Online                       bool        `json:"online"`
	Active                       bool        `json:"active"`
	Path                         string      `json:"path"`
}
type Policy struct {
	SNAT     bool `json:"snat"`
	Stateful bool `json:"stateful"`
}
type Tail struct {
	NodePrefs
	ControlURL                          string `json:"-"`
	Tailnet, Suffix, KeyExpiry, Version string
	IPs                                 []string
	DNS                                 bool     `json:"dns"`
	Accept                              bool     `json:"accept"`
	Stateful                            bool     `json:"stateful"`
	Accepted                            []string `json:"accepted"`
	Devices                             []Device `json:"devices"`
	HostCount                           int      `json:"total"`
	OnlineCount                         int      `json:"online"`
	Controller                          string   `json:"controller"`
	MTU                                 int      `json:"mtu"`
	Ready                               bool     `json:"ready"`
	Running                             bool     `json:"running"`
	IP                                  string   `json:"ip"`
	Host                                string   `json:"host"`
	State                               string   `json:"state"`
	Routes                              []string `json:"routes"`
	SNAT                                bool     `json:"snat"`
}
type Stats struct {
	Age int64  `json:"age"`
	RX  uint64 `json:"rx"`
	TX  uint64 `json:"tx"`
}
type Event struct {
	When    int64  `json:"when"`
	Message string `json:"message"`
	OK      bool   `json:"ok"`
}
type State struct {
	Table52       map[string][]string `json:"table52,omitempty"`
	RoutesJSON    bool                `json:"routesJSON"`
	PinnedLAN     string              `json:"-"`
	Service       Service
	ManagedRoutes []string
	Addresses     map[string]string `json:"addresses"`
	Neighbors     []string          `json:"neighbors"`
	LAN           []string          `json:"lan"`
	Config        Config            `json:"config"`
	Revision      string            `json:"revision"`
	Exists        bool              `json:"exists"`
	Running       bool              `json:"running"`
	Public        string            `json:"public"`
	TS            Tail              `json:"ts"`
	Forward       bool              `json:"forward"`
	Stats         map[string]Stats  `json:"stats"`
	Routes        []string          `json:"routes"`
	Events        []Event           `json:"events"`
	Restore       bool              `json:"restore"`
	Zones         []string          `json:"zones"`
	Block         string            `json:"block"`
}
type Plan struct {
	Steps    []string `json:"steps"`
	Revision string   `json:"revision"`
	Routes   []string `json:"routes"`
}

func encode(v any) []byte { b, _ := json.Marshal(v); return b }
func hash(v any) string   { h := sha256.Sum256(encode(v)); return hex.EncodeToString(h[:]) }
func generate() (string, error) {
	key, e := ecdh.X25519().GenerateKey(rand.Reader)
	if e != nil {
		return "", e
	}
	b := key.Bytes()
	b[0] &= 248
	b[31] &= 127
	b[31] |= 64
	return base64.StdEncoding.EncodeToString(b), nil
}
func pubkey(priv string) string {
	b, e := base64.StdEncoding.Strict().DecodeString(priv)
	if e != nil {
		return ""
	}
	key, e := ecdh.X25519().NewPrivateKey(b)
	if e != nil {
		return ""
	}
	return base64.StdEncoding.EncodeToString(key.PublicKey().Bytes())
}

var nameOK = regexp.MustCompile(`^[\p{Han}a-zA-Z0-9 _.-]{1,32}$`)
var domain = regexp.MustCompile(`^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)*[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$`)

func private(p netip.Prefix) bool {
	if !p.Addr().Is4() {
		return false
	}
	for _, s := range []string{"10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"} {
		r := netip.MustParsePrefix(s)
		if r.Bits() <= p.Bits() && r.Contains(p.Addr()) {
			return true
		}
	}
	return false
}
func host(a netip.Addr, p netip.Prefix) bool {
	if !p.Contains(a) || p.Masked().Addr() == a {
		return false
	}
	return p.Contains(a.Next())
}
func check(c Config, public string) error {
	pool, err := netip.ParsePrefix(c.Pool)
	if err != nil || !pool.Addr().Is4() || pool.Bits() != 16 || pool != pool.Masked() || pool.Addr().As4()[0] != 10 {
		return fmt.Errorf("分支地址池必须为 10.X.0.0/16")
	}
	srv, e := netip.ParsePrefix(c.Address)
	if e != nil || !private(srv) || srv.Bits() < 16 || srv.Bits() > 30 || !host(srv.Addr(), srv) {
		return fmt.Errorf("隧道地址应为私有 IPv4 主机地址，前缀 /16 至 /30")
	}
	if c.MTU < 1200 || c.MTU > 1420 {
		return fmt.Errorf("WireGuard MTU 需在 1200–1420 之间")
	}
	if c.Port < 1 || c.Port > 65535 {
		return fmt.Errorf("UDP 端口范围为 1–65535")
	}
	if !slices.Contains([]string{"closed", "ipv4", "ipv6", "any"}, c.WAN) || !regexp.MustCompile(`^[a-zA-Z0-9_]{1,11}$`).MatchString(c.Zone) || c.Zone == "wgate" {
		return fmt.Errorf("入口防火墙区域或协议族无效")
	}
	a, err := netip.ParseAddr(c.Endpoint)
	if err == nil {
		if a.Zone() != "" || a.Is4In6() || !a.IsGlobalUnicast() || a.Is4() && c.WAN == "ipv6" || a.Is6() && c.WAN == "ipv4" {
			return fmt.Errorf("入口地址与放行协议族不匹配，或并非单播 IP")
		}
	} else if c.Endpoint != "" && (!domain.MatchString(c.Endpoint) || len(c.Endpoint) > 253 || regexp.MustCompile(`^[.0-9]+$`).MatchString(c.Endpoint)) {
		return fmt.Errorf("公网入口请填写 IPv4、IPv6 或主机名，不带方括号和端口")
	}
	if len(c.Peers) > 253 || len(c.Static) > 32 {
		return fmt.Errorf("最多支持 253 个分支和 32 条静态路由")
	}
	prefixes := []netip.Prefix{srv.Masked()}
	seen := map[string]bool{public: true, srv.Addr().String(): true}
	validNet := func(s string) error {
		p, e := netip.ParsePrefix(s)
		if e != nil || !private(p) || p.Masked() != p {
			return fmt.Errorf("请输入规范的私有 IPv4 网络地址和前缀，例如 192.168.2.0/24")
		}
		for _, q := range prefixes {
			if p.Overlaps(q) {
				return fmt.Errorf("网段 %s 与 %s 重叠", p, q)
			}
		}
		prefixes = append(prefixes, p)
		return nil
	}
	if c.Direct || (c.Enabled && !c.Mesh) {
		return fmt.Errorf("仅支持中心转发，请重新确认组网设置")
	}
	if c.Mesh && c.Enabled {
		if e := validNet(c.LAN); e != nil {
			return fmt.Errorf("中心 LAN 无效或冲突，请检查网络设置")
		}
		if c.Summary && pool.Overlaps(netip.MustParsePrefix(c.LAN)) {
			return fmt.Errorf("汇总地址池与中心 LAN 重叠")
		}
		if len(c.Remote) > 32 {
			return fmt.Errorf("最多支持 32 条远端 Tailscale 子网")
		}
		for _, s := range c.Remote {
			if e := validNet(s); e != nil {
				return e
			}
		}
	}
	nSubnets := 0
	for _, b := range c.Peers {
		nSubnets += 1 + len(b.Extra)
		if nSubnets > 512 {
			return fmt.Errorf("分支 LAN 总数超过 512")
		}
		if len(b.Endpoint) > 260 {
			return fmt.Errorf("分支端点过长")
		}
		if !nameOK.MatchString(b.Name) || strings.TrimSpace(b.Name) == "" {
			return fmt.Errorf("分支名限 1–32 个汉字、字母、数字、空格或 _ . -")
		}
		a, err := netip.ParseAddr(b.IP)
		if err != nil || !host(a, srv) {
			return fmt.Errorf("分支 %s 隧道 IP 必须位于服务端隧道内", b.Name)
		}
		v, err := base64.StdEncoding.Strict().DecodeString(b.Key)
		if err != nil || len(v) != 32 || len(b.Key) != 44 {
			return fmt.Errorf("分支 %s 的 WireGuard 公钥格式不正确", b.Name)
		}
		p, _ := ecdh.X25519().NewPublicKey(v)
		k, _ := ecdh.X25519().NewPrivateKey(make([]byte, 32))
		if _, err = k.ECDH(p); err != nil {
			return fmt.Errorf("分支公钥无效")
		}
		for _, s := range []string{"name:" + strings.ToLower(strings.TrimSpace(b.Name)), b.IP, b.Key} {
			if seen[s] {
				return fmt.Errorf("分支名称、隧道地址或公钥重复，请检查 %s", b.Name)
			}
			seen[s] = true
		}
		for _, subnet := range b.subnets() {
			if err = validNet(subnet); err != nil {
				return err
			}
		}
	}
	for _, r := range c.Static {
		if e := validNet(r.CIDR); e != nil {
			return e
		}
		a, err := netip.ParseAddr(r.Gateway)
		if err != nil || !a.Is4() || !a.IsPrivate() {
			return fmt.Errorf("下一跳必须是 LAN 内的 IPv4 地址")
		}
	}
	return nil
}
func branches(c Config) []string {
	out := []string{}
	if c.Enabled {
		for _, p := range c.Peers {
			if p.Publish {
				out = append(out, p.subnets()...)
			}
		}
	}
	return out
}
func published(c Config) []string {
	a := branches(c)
	if mesh(c) {
		a = append(a, c.LAN)
	}
	return a
}
func mergeRoutes(old, c Config, ts Tail) ([]string, error) {
	prev, want := published(old), published(c)
	out := []string{}
	for _, s := range ts.Routes {
		p, err := netip.ParsePrefix(s)
		if err != nil || p != p.Masked() {
			return nil, fmt.Errorf("Tailscale 路由格式不兼容")
		}
		if slices.Contains(prev, s) || slices.Contains(want, s) && s == c.LAN || p.Bits() == 0 {
			continue
		}
		for _, dest := range want {
			if p.Overlaps(netip.MustParsePrefix(dest)) {
				return nil, fmt.Errorf("%s 与已有的 Tailscale 发布路由 %s 冲突", dest, s)
			}
		}
		out = append(out, s)
	}
	out = append(out, want...)
	slices.Sort(out)
	return out, nil
}
func splitRoutes(data string) []string {
	out := []string{}
	for _, l := range strings.Split(strings.TrimSpace(data), "\n") {
		if l != "" && len(out) < 2048 {
			out = append(out, l)
		}
	}
	return out
}

const tailRange = "100.64.0.0/10"

func verifyAccepted(c Config, routes []string) error {
	var local []string
	if c.Enabled {
		local = append(local, c.Address)
		for _, b := range c.Peers {
			local = append(local, b.subnets()...)
		}
		if mesh(c) {
			local = append(local, c.LAN)
		}
	}
	for _, r := range c.Static {
		local = append(local, r.CIDR)
	}
	for _, s := range routes {
		p, err := netip.ParsePrefix(s)
		if err != nil {
			return fmt.Errorf("接收路由无效")
		}
		for _, target := range local {
			if p.Overlaps(netip.MustParsePrefix(target)) {
				return fmt.Errorf("网段 %s 与 Tailscale 已接收路由 %s 重叠", target, s)
			}
		}
	}
	return nil
}
func verifyRoutes(old, c Config, lines []string) error {
	wanted := []string{}
	if c.Enabled {
		wanted = append(wanted, c.Address)
		if mesh(c) {
			wanted = append(wanted, tailRange)
		}
		if mesh(c) && c.Summary {
			wanted = append(wanted, c.Pool)
		}
		for _, b := range c.Peers {
			wanted = append(wanted, b.subnets()...)
		}
	}
	for _, r := range c.Static {
		wanted = append(wanted, r.CIDR)
	}
	lan := []netip.Prefix{}
	for _, l := range lines {
		f := strings.Fields(l)
		if len(f) < 2 || f[0] == "default" {
			continue
		}
		if mesh(old) && f[0] == "unreachable" && (f[1] == tailRange || old.Summary && f[1] == old.Pool) {
			continue
		}
		if strings.Contains(" unreachable prohibit blackhole throw ", " "+f[0]+" ") {
			f = f[1:]
		}
		s := f[0]
		if !strings.Contains(s, "/") {
			s += "/32"
		}
		p, e := netip.ParsePrefix(s)
		if e != nil || p.Bits() == 0 {
			continue
		}
		dev, via := "", ""
		for i, v := range f[:len(f)-1] {
			if v == "dev" {
				dev = f[i+1]
			}
			if v == "via" {
				via = f[i+1]
			}
		}
		if dev == "wgway" && old.Enabled {
			continue
		}
		if via == "" && dev != "" && p.Bits() < 31 && dev != "tailscale0" {
			lan = append(lan, p)
		}
		if slices.Contains(old.Static, Static{s, via}) {
			continue
		}
		for _, x := range wanted {
			if netip.MustParsePrefix(x).Overlaps(p) {
				return fmt.Errorf("目标 %s 与系统路由 %s (%s) 重叠", x, s, dev)
			}
		}
	}
	for _, r := range c.Static {
		a := netip.MustParseAddr(r.Gateway)
		if !slices.ContainsFunc(lan, func(p netip.Prefix) bool { return host(a, p) }) {
			return fmt.Errorf("%s 不在直连网段内", a)
		}
	}
	return nil
}

// A migration affects only peers carried over from a previous topology.
func needsPeerMigration(old, next Config) bool {
	if !old.Direct && !(old.Enabled && !old.Mesh) {
		return false
	}
	for _, p := range old.Peers {
		if slices.ContainsFunc(next.Peers, func(n Peer) bool { return p.Key == n.Key }) {
			return true
		}
	}
	return false
}

func plan(s State, c Config) (Plan, error) {
	if c.Enabled && c.WAN != "closed" && !slices.Contains(s.Zones, c.Zone) {
		return Plan{}, fmt.Errorf("找不到入口防火墙区域 %s", c.Zone)
	}
	if s.Block != "" {
		return Plan{}, fmt.Errorf("%s", s.Block)
	}
	if err := check(c, s.Public); err != nil {
		return Plan{}, err
	}
	if err := verifyAccepted(c, s.TS.Accepted); err != nil {
		return Plan{}, err
	}
	if err := verifyRoutes(s.Config, c, s.Routes); err != nil {
		return Plan{}, err
	}
	desired, e := mergeRoutes(s.Config, c, s.TS)
	if e != nil {
		return Plan{}, e
	}
	if len(published(c))+len(published(s.Config)) > 0 {
		if !s.TS.Ready || !s.TS.Running {
			return Plan{}, fmt.Errorf("请先启动并登录 Tailscale，确认可读取客户端偏好设置")
		}
		if ip, err := netip.ParseAddr(s.TS.IP); err != nil || !netip.MustParsePrefix(tailRange).Contains(ip) {
			return Plan{}, fmt.Errorf("本机 Tailscale IPv4 地址必须在 %s 内", tailRange)
		}
		if mesh(c) {
			if !slices.Contains(s.LAN, c.LAN) || !slices.Contains(s.Zones, "lan") {
				return Plan{}, fmt.Errorf("需要匹配中心机实际 lan 子网和 lan 防火墙区域")
			}
			if !s.Service.FW4Managed && hasExit(s.TS) {
				return Plan{}, fmt.Errorf("本机正在提供出口节点，不能切换到无 SNAT 模式")
			}
			for _, r := range c.Remote {
				if !slices.Contains(s.TS.Accepted, r) {
					return Plan{}, fmt.Errorf("未找到已接受的远端路由 %s，请先核对 table 52", r)
				}
			}
		}
		if len(published(c)) > 0 && (!s.Forward || (!mesh(c) && !mesh(s.Config) && !s.TS.SNAT)) {
			return Plan{}, fmt.Errorf("未启用 IPv4 转发或 Tailscale SNAT，请先检查现有配置，避免影响其他已发布网段")
		}
	}
	if s.PinnedLAN != "" && !slices.Contains(desired, s.PinnedLAN) && slices.Contains(s.TS.Routes, s.PinnedLAN) {
		for _, r := range desired {
			if netip.MustParsePrefix(r).Overlaps(netip.MustParsePrefix(s.PinnedLAN)) {
				return Plan{}, fmt.Errorf("与原有 LAN 发布冲突")
			}
		}
		desired = append(desired, s.PinnedLAN)
		slices.Sort(desired)
	}

	p := Plan{Revision: s.Revision, Routes: desired}
	if mesh(c) {
		p.Steps = append(p.Steps, "中心转发 · 保留源 IPv4 · 中心 LAN "+c.LAN)
		if s.Service.FW4Managed {
			p.Steps = append(p.Steps, "WayGate 继续管理 fw4，组网流量保留源地址，出口流量仍做地址转换。请先确认主路由回程。")
		} else {
			p.Steps = append(p.Steps, "全局变更 · 关闭 Tailscale 子网 SNAT 和有状态过滤")
		}
		if needsPeerMigration(s.Config, c) {
			p.Steps = append(p.Steps, "旧模式迁移，应用后请更新保留的旧分支配置")
		}
		p.Steps = append(p.Steps, "节点回程 "+tailRange+" · 阻断未命中 Tailscale 的目标，请核对上游运营商地址冲突")
		if c.Summary {
			p.Steps = append(p.Steps, "主路由汇总 "+c.Pool+" · 未分配目标返回不可达，避免回程环路")
		}
		if len(c.Peers) > 0 {
			p.Steps = append(p.Steps, "WireGuard 分支经中心转发，请核对各分支回程路由")
		}
		for _, r := range c.Remote {
			p.Steps = append(p.Steps, "纳入已接收的 Tailscale 子网 "+r)
		}
		p.Steps = append(p.Steps, "本机发布清单 · "+strings.Join(desired, "，"))
	} else if mesh(s.Config) {
		p.Steps = append(p.Steps, "停用中心转发，保留原有 LAN 发布及出口设置")
	}
	if c.Enabled {
		p.Steps = append(p.Steps, fmt.Sprintf("启用 wgway · %s · UDP %d · MTU %d", c.Address, c.Port, c.MTU))
	} else {
		p.Steps = append(p.Steps, "停用 wgway，撤销托管的分支路由及转发规则")
	}
	if c.Enabled && s.TS.MTU > 0 && c.MTU != s.TS.MTU {
		p.Steps = append(p.Steps, fmt.Sprintf("两段 MTU 为 %d / %d，IPv4 TCP 建议 MSS 上限 %d", s.TS.MTU, c.MTU, min(c.MTU, s.TS.MTU)-40))
	}
	if c.Enabled && c.WAN != "closed" {
		p.Steps = append(p.Steps, fmt.Sprintf("允许 %s 区入站 UDP %d · %s", c.Zone, c.Port, map[string]string{"any": "IPv4 + IPv6", "ipv4": "IPv4", "ipv6": "IPv6"}[c.WAN]))
	}
	for _, b := range c.Peers {
		if c.Enabled {
			p.Steps = append(p.Steps, b.Name+" · "+strings.Join(b.subnets(), "、")+" → wgway / "+b.IP)
		}
	}
	for _, r := range c.Static {
		p.Steps = append(p.Steps, "LAN 静态路由 "+r.CIDR+" → "+r.Gateway)
	}
	for _, r := range s.Config.Static {
		if !slices.Contains(c.Static, r) {
			p.Steps = append(p.Steps, "移除静态路由 "+r.CIDR+" → "+r.Gateway)
		}
	}
	for _, b := range s.Config.Peers {
		if !slices.ContainsFunc(c.Peers, func(n Peer) bool { return n.Key == b.Key && slices.Equal(n.subnets(), b.subnets()) }) {
			p.Steps = append(p.Steps, "移除旧分支配置 "+b.Name+" · "+strings.Join(b.subnets(), "、"))
		}
	}
	for _, r := range published(s.Config) {
		if !slices.Contains(desired, r) {
			p.Steps = append(p.Steps, "撤销发布 "+r)
		}
	}
	for _, r := range branches(c) {
		p.Steps = append(p.Steps, "双向互通 · "+r)
	}
	return p, nil
}
func stats(hand, traffic string) map[string]Stats {
	out := map[string]Stats{}
	for _, l := range splitRoutes(hand) {
		f := strings.Fields(l)
		if len(f) != 2 {
			continue
		}
		n, _ := strconv.ParseInt(f[1], 10, 64)
		age := int64(-1)
		if n > 0 {
			age = max(0, time.Now().Unix()-n)
		}
		out[f[0]] = Stats{Age: age}
	}
	for _, l := range splitRoutes(traffic) {
		f := strings.Fields(l)
		if len(f) != 3 {
			continue
		}
		v, ok := out[f[0]]
		if !ok {
			continue
		}
		v.RX, _ = strconv.ParseUint(f[1], 10, 64)
		v.TX, _ = strconv.ParseUint(f[2], 10, 64)
		out[f[0]] = v
	}
	return out
}
