package main

import (
	"fmt"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

const initTS = "/etc/init.d/tailscale"
const tsFile = "/etc/config/tailscale"
const dhcpFile = "/etc/config/dhcp"
const lowLine = "  procd_append_param env GOGC=10 # WayGate memory\n"

type Service struct {
	FW4Managed                                                bool
	MTU                                                       int
	Port                                                      int
	Backend                                                   string
	LowMemory, Boot, Stdout, Stderr, ForwardDNS, AutoFirewall bool
}

func serviceStatus() Service {
	opts, _ := run("uci", "show", "tailscale.settings")
	getOpt := func(k, d string) string {
		for _, l := range strings.Split(opts, "\n") {
			if v, ok := strings.CutPrefix(l, "tailscale.settings."+k+"="); ok {
				return strings.Trim(v, "'")
			}
		}
		return d
	}
	port, _ := strconv.Atoi(getOpt("port", "41641"))
	_, err := run(initTS, "enabled")
	mtu := 0
	if match := mtuLine.FindSubmatch(get(initTS)); len(match) > 1 {
		mtu, _ = strconv.Atoi(string(match[1]))
	}
	return Service{FW4Managed: fwActive(), MTU: mtu, Port: port, Backend: getOpt("fw_mode", "nftables"), Boot: err == nil,
		Stdout: getOpt("log_stdout", "1") == "1", Stderr: getOpt("log_stderr", "1") == "1",
		LowMemory:  strings.Contains(string(get(initTS)), lowLine),
		ForwardDNS: getOpt("waygate_dns", "") != "", AutoFirewall: strings.Contains(string(get(fwfile)), "'wgtail_zone'")}
}

// Stage UCI changes in a private directory. Never commit unrelated LuCI deltas.
func stageOptions(name string, old []byte, lines ...string) ([]byte, error) {
	dir, err := os.MkdirTemp("", "waygate-uci-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	if err = os.Mkdir(dir+"/delta", 0700); err != nil {
		return nil, err
	}
	path := dir + "/" + name
	if err = atomic(path, old); err != nil {
		return nil, err
	}
	for _, line := range append(lines, "commit "+name) {
		op, arg, _ := strings.Cut(line, " ")
		if _, err = run("uci", "-c", dir, "-t", dir+"/delta", op, arg); err != nil {
			return nil, fmt.Errorf("无法处理 %s 配置", name)
		}
	}
	return os.ReadFile(path)
}

type edit struct {
	file          string
	before, after []byte
}

func commitEdits(edits []edit, apply, restore func() error) error {
	for _, x := range edits {
		if string(get(x.file)) != string(x.before) {
			return fmt.Errorf("配置发生变化，请刷新")
		}
	}
	var done []edit
	write := func(x edit, data []byte) error {
		if err := atomic(x.file, data); err != nil {
			return err
		}
		if x.file == initTS {
			return os.Chmod(initTS, 0755)
		}
		return nil
	}
	var err error
	for _, x := range edits {
		done = append(done, x)
		if err = write(x, x.after); err != nil {
			break
		}
	}
	if err == nil {
		err = apply()
	}
	if err == nil {
		return nil
	}
	failed := false
	for _, x := range done {
		if write(x, x.before) != nil {
			failed = true
		}
	}
	if restore() != nil || failed {
		return fmt.Errorf("操作及恢复失败，请检查系统配置")
	}
	return fmt.Errorf("操作未成功，已恢复原配置：%w", err)
}
func service(action string) error { _, err := run(initTS, action); return err }

var mtuLine = regexp.MustCompile(`(?m)^  procd_append_param env TS_DEBUG_MTU=([0-9]+) # WayGate MTU\n`)

func initOptions(data string, low bool, mtu int) (string, error) {
	if mtu != 0 && (mtu < 1280 || mtu > 9000) {
		return "", fmt.Errorf("MTU 须在 1280 至 9000 之间，0 表示默认")
	}
	updated := mtuLine.ReplaceAllString(strings.Replace(data, lowLine, "", 1), "")
	needle := "  procd_close_instance"
	if strings.Count(updated, needle) != 1 || low && strings.Contains(updated, "GOGC=") || mtu != 0 && strings.Contains(updated, "TS_DEBUG_MTU=") {
		return "", fmt.Errorf("启动脚本已有自定义环境变量或格式不兼容")
	}
	env := ""
	if low {
		env += lowLine
	}
	if mtu != 0 {
		env += fmt.Sprintf("  procd_append_param env TS_DEBUG_MTU=%d # WayGate MTU\n", mtu)
	}
	return strings.Replace(updated, needle, env+needle, 1), nil
}

func daemonChange(s State, q ConsoleRequest) error {
	old := s.Service
	if q.Backend != "nftables" && q.Backend != "iptables" || q.Port < 1 || q.Port > 65535 || s.Config.Enabled && q.Port == s.Config.Port || strconv.Itoa(q.Port) == s.TS.relay() {
		return fmt.Errorf("防火墙后端或 UDP 端口无效或冲突")
	}
	if mesh(s.Config) && q.Backend != old.Backend {
		return fmt.Errorf("双向组网期间不能切换防火墙后端")
	}
	prev := get(tsFile)
	bit := func(v bool) string {
		if v {
			return "1"
		}
		return "0"
	}
	next, err := stageOptions("tailscale", prev, "set tailscale.settings.port="+strconv.Itoa(q.Port), "set tailscale.settings.fw_mode="+q.Backend, "set tailscale.settings.log_stdout="+bit(q.Stdout), "set tailscale.settings.log_stderr="+bit(q.Stderr))
	if err != nil {
		return err
	}
	edits := []edit{{tsFile, prev, next}}
	if q.LowMemory != old.LowMemory || q.MTU != old.MTU {
		data := string(get(initTS))
		updated, e := initOptions(data, q.LowMemory, q.MTU)
		if e != nil {
			return e
		}
		edits = append(edits, edit{initTS, []byte(data), []byte(updated)})
	}
	running := service("running") == nil
	apply := func(boot bool) error {
		if boot != old.Boot || q.Boot != old.Boot {
			action := "disable"
			if boot {
				action = "enable"
			}
			if err := service(action); err != nil {
				return err
			}
		}
		if running && (q.MTU != old.MTU || q.Port != old.Port || q.LowMemory != old.LowMemory || q.Backend != old.Backend || q.Stdout != old.Stdout || q.Stderr != old.Stderr) {
			return service("restart")
		}
		return nil
	}
	return commitEdits(edits, func() error { return apply(q.Boot) }, func() error { return apply(old.Boot) })
}

func dnsChange(s State, q ConsoleRequest) error {
	if !s.TS.Ready || !s.TS.Running || !slices.Contains([]string{"off", "magic", "forward"}, q.DNS) {
		return fmt.Errorf("请检查连接和 DNS 模式")
	}
	var edits []edit
	if s.Service.ForwardDNS || q.DNS == "forward" {
		old, _ := run("uci", "get", "tailscale.settings.waygate_dns")
		prev := get(dhcpFile)
		ts := get(tsFile)
		var lines []string
		if old != "" {
			if !validSuffix(old) {
				return fmt.Errorf("原 DNS 后缀无效")
			}
			lines = append(lines, "del_list dhcp.@dnsmasq[0].server=/"+old+"/100.100.100.100")
		}
		tsLine := "delete tailscale.settings.waygate_dns"
		if q.DNS == "forward" {
			suffix := strings.TrimSuffix(s.TS.Suffix, ".")
			if !validSuffix(suffix) {
				return fmt.Errorf("控制服务器没有可用的 MagicDNS 后缀")
			}
			servers, _ := run("uci", "get", "dhcp.@dnsmasq[0].server")
			for _, server := range strings.Fields(servers) {
				if strings.Contains(server, "/"+suffix+"/") && server != "/"+old+"/100.100.100.100" {
					return fmt.Errorf("此域名已有其他 DNS 转发配置")
				}
			}
			lines = append(lines, "add_list dhcp.@dnsmasq[0].server=/"+suffix+"/100.100.100.100")
			tsLine = "set tailscale.settings.waygate_dns=" + suffix
		}
		dhcp, e := stageOptions("dhcp", prev, lines...)
		if e != nil {
			return e
		}
		next, e := stageOptions("tailscale", ts, tsLine)
		if e != nil {
			return e
		}
		edits = []edit{{dhcpFile, prev, dhcp}, {tsFile, ts, next}}
	}
	apply := func(v bool) error {
		if len(edits) > 0 {
			if _, e := run("/etc/init.d/dnsmasq", "reload"); e != nil {
				return e
			}
		}
		_, e := run("tailscale", "set", "--accept-dns="+strconv.FormatBool(v))
		return e
	}
	return commitEdits(edits, func() error { return apply(q.DNS == "magic") }, func() error { return apply(s.TS.DNS) })
}
func validSuffix(v string) bool {
	return len(v) <= 253 && strings.Contains(v, ".") && domain.MatchString(v)
}

const zoneBlock = `
config zone 'wgtail_zone'
 option name 'wgtail'
 list device 'tailscale0'
 option input 'ACCEPT'
 option output 'ACCEPT'
 option forward 'REJECT'
 option masq '1'
 option mtu_fix '1'
config forwarding 'wgtail_lan'
 option src 'wgtail'
 option dest 'lan'
config forwarding 'wgtail_back'
 option src 'lan'
 option dest 'wgtail'
`
const wanBlock = `config forwarding 'wgtail_wan'
 option src 'wgtail'
 option dest 'wan'
`

func firewallChange(s State, enable bool) error {
	before := string(get(fwfile))
	after := before
	if enable {
		if mesh(s.Config) || !slices.Contains(s.Zones, "lan") {
			return fmt.Errorf("双向组网或缺少 lan 区域，不能自动配置")
		}
		if tailBinding(before, string(get(netfile))) {
			return fmt.Errorf("已存在 Tailscale 绑定或防火墙规则，请手动核对")
		}
		after += zoneBlock
		if slices.Contains(s.Zones, "wan") {
			after += wanBlock
		}
	} else {
		var e error
		after, e = removeZone(before)
		if e != nil {
			return e
		}
	}
	reload := func() error {
		if _, e := run("fw4", "check"); e != nil {
			return e
		}
		_, e := run("fw4", "reload")
		return e
	}
	return commitEdits([]edit{{fwfile, []byte(before), []byte(after)}}, reload, reload)
}
func systemChange(s State, q ConsoleRequest) error {
	if q.Action == "dns" || q.Action == "daemon" {
		if err := pendingUCI("dhcp", "tailscale"); err != nil {
			return err
		}
	}
	switch q.Action {
	case "dns":
		return dnsChange(s, q)
	case "daemon":
		return daemonChange(s, q)
	case "firewall", "unfirewall":
		return firewallChange(s, q.Action == "firewall")
	case "start":
		return service("start")
	case "restart":
		return service("restart")
	case "stop":
		if len(published(s.Config)) > 0 || s.Service.ForwardDNS {
			return fmt.Errorf("请先撤销子网发布和 DNS 转发")
		}
		return service("stop")
	}
	return fmt.Errorf("操作无效")
}

// Match UCI sections, not incidental references in WayGate packet rules.
// UCI commits may change whitespace, quoting and section order.
func tailBinding(fw, net string) bool {
	for _, text := range []string{fw, net} {
		section := ""
		for _, line := range strings.Split(text, "\n") {
			f := strings.Fields(line)
			if len(f) < 2 {
				continue
			}
			if f[0] == "config" {
				section = strings.Trim(f[1], "'\"")
				continue
			}
			if (section == "zone" || section == "interface" || section == "device") && (f[0] == "list" || f[0] == "option") && slices.Contains([]string{"device", "network", "ifname", "name"}, f[1]) && strings.Contains(line, "tailscale") {
				return true
			}
		}
	}
	return strings.Contains(fw, "wgtail")
}
func removeZone(before string) (string, error) { return stripZone(before, zoneBlock) }
func stripZone(before, template string) (string, error) {
	// Compare full canonical sections before removing any of them.
	normalize := func(text string) string { return strings.Join(strings.Fields(text), " ") }
	section := regexp.MustCompile(`(?m)^\s*config[ \t]+`)
	split := func(text string) []string {
		loc := section.FindAllStringIndex(text, -1)
		var out []string
		start := 0
		for _, m := range loc {
			out = append(out, text[start:m[0]])
			start = m[0]
		}
		return append(out, text[start:])
	}
	expected := map[string]bool{}

	if strings.Contains(before, "'wgtail_wan'") {
		template += wanBlock
	}
	for _, v := range split(template) {
		if strings.TrimSpace(v) != "" {
			expected[normalize(v)] = true
		}
	}
	var out strings.Builder
	for _, v := range split(before) {
		if expected[normalize(v)] {
			delete(expected, normalize(v))
		} else {
			out.WriteString(v)
		}
	}
	if len(expected) != 0 || strings.Contains(out.String(), "wgtail") {
		return "", fmt.Errorf("存在其他引用或防火墙规则已修改，请手动核对")
	}
	return out.String(), nil
}
