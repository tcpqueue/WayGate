package main

import (
	"encoding/json"
	"fmt"
	"net/netip"
	"os"
	"strings"
)

const fwInclude = "/etc/nftables.d/90-waygate-tailscale.nft"

// The existing fw4 zone is the authority for forwarding and local access.
// Only forwarded packets from the tunnel receive source NAT. No mark bits
// are reserved, so policy routing and other OpenWrt packages keep their marks.
const fwRules = `# WayGate: managed Tailscale forwarding
chain waygate_ts_input {
 type filter hook input priority filter - 1; policy accept;
 iifname "lo" fib saddr type local return
 iifname != "tailscale0" ip saddr 100.115.92.0/23 return
 iifname != "tailscale0" ip saddr 100.64.0.0/10 counter drop
}
chain waygate_ts_forward {
 type filter hook forward priority filter - 1; policy accept;
 oifname "tailscale0" ip saddr 100.64.0.0/10 counter drop
}
chain waygate_ts_nat {
 type nat hook postrouting priority srcnat - 1; policy accept;
 iifname "tailscale0" oifname != "tailscale0" meta nfproto ipv4 counter masquerade
 iifname "tailscale0" oifname != "tailscale0" meta nfproto ipv6 counter masquerade
}
`

func hubZone() string { return strings.Replace(zoneBlock, "option masq '1'", "option masq '0'", 1) }
func managedRules(c Config) string {
	if !mesh(c) {
		return fwRules
	}
	dst := published(c)
	for _, r := range dst {
		p, e := netip.ParsePrefix(r)
		if e != nil || !p.Addr().Is4() || !private(p) {
			return ""
		}
	}
	return strings.Replace(fwRules, " iifname \"tailscale0\" oifname", " iifname \"tailscale0\" ip daddr { "+strings.Join(dst, ", ")+" } counter return\n iifname \"tailscale0\" oifname", 1)
}
func fwActive() bool {
	var saved Saved
	_ = json.Unmarshal(get(store), &saved)
	rules := managedRules(saved.Config)
	return rules != "" && string(get(fwInclude)) == rules
}
func setMode(m string) error {
	if _, e := tsCommand(8, "", "set", "--netfilter-mode="+m); e != nil {
		return e
	}
	if t := tail(); !t.Ready || mode(t.NetfilterMode) != m {
		return fmt.Errorf("Tailscale 模式未生效")
	}
	return nil
}
func reloadFW(active bool) error {
	if _, e := run("fw4", "check"); e != nil {
		return e
	}
	if _, e := run("fw4", "reload"); e != nil {
		return e
	}
	for _, name := range []string{"waygate_ts_input", "waygate_ts_forward", "waygate_ts_nat"} {
		v, e := run("nft", "list", "chain", "inet", "fw4", name)
		if !active && e == nil && !strings.Contains(v, "counter") {
			_, e = run("nft", "delete", "chain", "inet", "fw4", name)
			if e != nil {
				return e
			}
			continue
		}
		if (e == nil && strings.Contains(v, "counter")) != active {
			return fmt.Errorf("fw4 链校验失败: %s", name)
		}
	}
	return nil
}
func switchFW(s State, enable bool) error {
	if !s.TS.Ready || !s.TS.Running || mesh(s.Config) {
		return fmt.Errorf("请先连接 Tailscale 并退出双向组网")
	}
	if err := busy(); err != nil {
		return err
	}
	if enable {
		if !s.Service.AutoFirewall || !s.TS.SNAT || s.TS.Stateful || s.TS.NetfilterMode != 2 || usingExit(s.TS) {
			return fmt.Errorf("需要标准自动防火墙、自动管理、子网 SNAT，且未使用远端出口或有状态过滤")
		}
		if _, e := removeZone(string(get(fwfile))); e != nil {
			return e
		}
		if _, e := os.Lstat(fwInclude); !os.IsNotExist(e) {
			return fmt.Errorf("fw4 文件已存在，拒绝覆盖")
		}
		if v, e := run("nft", "list", "chain", "inet", "fw4", "forward_wgtail"); e != nil || !strings.Contains(v, "accept_to_lan") {
			return fmt.Errorf("未检测到生效的 LAN 转发")
		}
		return commitEdits([]edit{{fwInclude, nil, []byte(fwRules)}}, func() error {
			if e := reloadFW(true); e != nil {
				return e
			}
			return setMode("off")
		}, func() error {
			a := setMode("on")
			b := reloadFW(false)
			if a != nil {
				return a
			}
			return b
		})
	}
	if !fwActive() {
		return fmt.Errorf("规则已被修改，拒绝删除")
	}
	if e := setMode("on"); e != nil {
		return e
	}
	return commitEdits([]edit{{fwInclude, []byte(fwRules), nil}}, func() error { return reloadFW(false) }, func() error {
		if e := reloadFW(true); e != nil {
			return e
		}
		return setMode("off")
	})
}
