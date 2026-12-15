package main

import (
	"encoding/json"
	"fmt"
	"net"
	"net/netip"
	"strconv"
	"strings"
)

func mesh(c Config) bool { return c.Mesh && c.Enabled }
func validEndpoint(s string) bool {
	h, port, e := net.SplitHostPort(s)
	if e != nil || h == "" {
		return false
	}
	n, err := strconv.Atoi(port)
	if err != nil || n < 1 || n > 65535 || strconv.Itoa(n) != port {
		return false
	}
	if ip, e := netip.ParseAddr(h); e == nil {
		return ip.IsGlobalUnicast() && ip.Zone() == "" && !ip.Is4In6()
	}
	return len(h) < 254 && domain.MatchString(h)
}
func localLAN() ([]string, map[string]string) {
	addr := map[string]string{}
	out := []string{}
	s, e := run("ubus", "call", "network.interface.lan", "status")
	var info struct {
		IP []struct {
			Address string
			Mask    int
		} `json:"ipv4-address"`
	}
	if e != nil || json.Unmarshal([]byte(s), &info) != nil {
		return out, addr
	}
	for _, n := range info.IP {
		a, e := netip.ParseAddr(n.Address)
		p := netip.PrefixFrom(a, n.Mask)
		if e == nil && p.IsValid() && private(p) {
			addr[p.Masked().String()] = n.Address
			out = append(out, p.Masked().String())
		}
	}
	return out, addr
}
func accepted() []string {
	out := []string{}
	v, e := run("ip", "-4", "route", "show", "table", "52")
	if e != nil {
		return out
	}
	for _, l := range splitRoutes(v) {
		f := strings.Fields(l)
		if len(f) < 3 || f[1] != "dev" || f[2] != "tailscale0" {
			continue
		}
		x := f[0]
		if !strings.Contains(x, "/") {
			x += "/32"
		}
		p, e := netip.ParsePrefix(x)
		if e == nil && private(p) {
			out = append(out, p.Masked().String())
		}
	}
	return out
}

// Zone forwarding is deliberately narrower than a zone-wide ACCEPT.
// Direction-specific device matching also works without a Tailscale zone.
func meshRules(c Config) string {
	var out strings.Builder
	tunnel := append([]string{"100.64.0.0/10"}, c.Remote...)
	lan := []string{c.LAN}
	wg := branches(c)
	rule := func(name, src, dst, dir string, from, to []string) {
		if len(from) == 0 || len(to) == 0 {
			return
		}
		fmt.Fprintf(&out, "\nconfig rule 'wayg_%s'\n option name 'WayGate-%s'\n option src '%s'\n option dest '%s'\n option proto 'all'\n option family 'ipv4'\n option target 'ACCEPT'\n", name, name, src, dst)
		if dir != "" {
			fmt.Fprintf(&out, " option device 'tailscale0'\n option direction '%s'\n", dir)
		}
		for _, s := range from {
			fmt.Fprintf(&out, " list src_ip '%s'\n", s)
		}
		for _, s := range to {
			fmt.Fprintf(&out, " list dest_ip '%s'\n", s)
		}
	}
	rule("ts_lan", "*", "lan", "in", tunnel, lan)
	rule("lan_ts", "lan", "*", "out", lan, tunnel)
	rule("ts_wg", "*", "wgate", "in", tunnel, wg)
	rule("wg_ts", "wgate", "*", "out", wg, tunnel)
	rule("lan_wg", "lan", "wgate", "", lan, wg)
	rule("wg_lan", "wgate", "lan", "", wg, lan)
	if !c.Direct && len(wg) > 1 {
		rule("wg_wg", "wgate", "wgate", "", wg, wg)
	}
	return out.String()
}
