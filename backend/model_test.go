package main

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
)

func base(t *testing.T) Config {
	t.Helper()
	key, err := generate()
	if err != nil {
		t.Fatal(err)
	}
	return Config{Mesh: true, Address: "10.60.1.1/24", Port: 51820, MTU: 1280, Enabled: true, Zone: "lan", Pool: "10.60.0.0/16", WAN: "ipv6", Endpoint: "2001:db8::1", LAN: "192.168.1.0/24", Peers: []Peer{{Name: "B", IP: "10.60.1.2", Key: pubkey(key), CIDR: "10.60.2.0/24", Publish: true, Endpoint: "[2001:db8::2]:51820"}}}
}
func TestValidation(t *testing.T) {
	c := base(t)
	if err := check(c, ""); err != nil {
		t.Fatal(err)
	}
	for name, mutate := range map[string]func(*Config){
		"default":    func(c *Config) { c.Peers[0].CIDR = "0.0.0.0/0" },
		"overlap":    func(c *Config) { c.Peers[0].CIDR = "10.60.1.0/24" },
		"badNetwork": func(c *Config) { c.Peers[0].CIDR = "10.60.2.4/24" },
		"public":     func(c *Config) { c.Peers[0].CIDR = "198.51.100.0/24" },
		"direct":     func(c *Config) { c.Mesh = true; c.Direct = true; c.Peers[0].Endpoint = "host:99999" },
		"quoted":     func(c *Config) { c.Peers[0].Name = "foo'\n" },
		"zone":       func(c *Config) { c.Zone = "a'\n" },
		"mtu":        func(c *Config) { c.MTU = 1421 },
		"ip":         func(c *Config) { c.Peers[0].IP = "10.60.1.255" },
		"key":        func(c *Config) { c.Peers[0].Key = strings.Repeat("A", 43) + "=" },
		"listen":     func(c *Config) { c.Port = 65536 },
		"family":     func(c *Config) { c.Endpoint = "192.168.1.1" },
		"pool":       func(c *Config) { c.Pool = "100.64.0.0/16" },
		"dupe":       func(c *Config) { c.Peers = append(c.Peers, c.Peers[0]) },
	} {
		t.Run(name, func(t *testing.T) {
			c := base(t)
			mutate(&c)
			if check(c, "") == nil {
				t.Fatal("invalid configuration accepted")
			}
		})
	}
}
func TestPreserveExternal(t *testing.T) {
	old := base(t)
	curr := base(t)
	curr.Peers[0].CIDR = "10.60.3.0/24"
	got, e := mergeRoutes(old, curr, Tail{Routes: []string{"::/0", "0.0.0.0/0", "fd00::/48", "10.60.2.0/24", "192.168.7.0/24"}})
	if e != nil || !slices.Equal(got, []string{"10.60.3.0/24", "192.168.1.0/24", "192.168.7.0/24", "fd00::/48"}) {
		t.Fatalf("lost routes %v %v", got, e)
	}
	if _, e = mergeRoutes(old, curr, Tail{Routes: []string{"10.60.0.0/16"}}); e == nil {
		t.Fatal("accepted competing advertisement")
	}
}
func TestPlan(t *testing.T) {
	c := base(t)
	s := State{Zones: []string{"lan"}, LAN: []string{c.LAN}, TS: Tail{Ready: true, Running: true, SNAT: true, IP: "100.64.0.1"}, Forward: true, Routes: []string{"192.168.1.0/24 dev br-lan"}}
	if _, e := plan(s, c); e != nil {
		t.Fatal(e)
	}
	c.Mesh = true
	c.Summary = true
	if _, e := plan(s, c); e != nil {
		t.Fatal(e)
	}
	s.TS.Routes = []string{"0.0.0.0/0"}
	if _, e := plan(s, c); e == nil {
		t.Fatal("exit node conflict")
	}
	s.TS.Routes = nil
	s.TS.IP = "10.60.0.1"
	if _, e := plan(s, c); e == nil {
		t.Fatal("non-Tailscale address")
	}
	s.TS.IP = "100.64.0.1"
	s.TS.Accepted = []string{"10.60.2.0/24"}
	if _, e := plan(s, c); e == nil {
		t.Fatal("remote route conflict")
	}
	s.TS.Accepted = nil
	s.Routes = append(s.Routes, "100.75.1.0/24 dev upstream")
	if _, e := plan(s, c); e == nil {
		t.Fatal("provider CGNAT conflict")
	}
	s.Routes = s.Routes[:1]
	s.Routes = append(s.Routes, "10.60.4.0/24 via 192.168.1.254 dev br-lan")
	if _, e := plan(s, c); e == nil {
		t.Fatal("conflicting summary route")
	}
}
func TestFirewall(t *testing.T) {
	c := base(t)
	priv, _ := generate()
	n, f := render(c, priv)
	if !strings.Contains(n, "route_allowed_ips '1'") || strings.Contains(f, "masq") {
		t.Fatal("invalid firewall policy")
	}
	c.Mesh = true
	n, f = render(c, priv)
	if strings.Contains(f, "masq") || strings.Contains(f, "WayGate-wg_wg") || !strings.Contains(f, "WayGate-wg_ts") {
		t.Fatal("mesh firewall")
	}
	if strings.Contains(string(encode(State{Config: c, Public: pubkey(priv)})), priv) || !strings.Contains(n, priv) {
		t.Fatal("private key handling")
	}
	c.Enabled = false
	n, f = render(c, priv)
	if strings.Contains(n, "wgway") || strings.Contains(n, priv) || f != "" || len(published(c)) > 0 {
		t.Fatal("disabled")
	}
}
func TestClientOptions(t *testing.T) {
	q := ClientOptions{Server: "https://control.example.com:8080", Key: strings.Repeat("a", 30), Host: "gw-01", Firewall: "on"}
	if q.validate(true) != nil {
		t.Fatal("invalid valid options")
	}
	for _, s := range []string{"http://host", "https://user:pass@host", "https://a/b", "https://example.com/#bad", "javascript:alert(1)"} {
		q.Server = s
		if q.validate(true) == nil {
			t.Fatalf("unsafe URL %s", s)
		}
	}
}
func TestCapacity(t *testing.T) {
	c := base(t)
	c.Peers = nil
	c.Mesh = true
	c.Summary = true
	for i := 2; i < 255; i++ {
		k, _ := generate()
		c.Peers = append(c.Peers, Peer{Name: fmt.Sprintf("site-%d", i), Key: pubkey(k), CIDR: fmt.Sprintf("10.60.%d.0/24", i), IP: fmt.Sprintf("10.60.1.%d", i), Publish: true})
	}
	if e := check(c, ""); e != nil {
		t.Fatal(e)
	}
	if len(published(c)) != 254 {
		t.Fatal("truncated peer set")
	}
	wire, _ := json.Marshal(map[string]string{"payload": string(encode(Request{Config: c}))})
	if len(wire) > 262144 {
		t.Fatal("rpc input size")
	}
}

func TestPeerSubnets(t *testing.T) {
	got := peerRoutes([]string{"100.64.0.2", "fd7a:115c:a1e0::2", "192.168.5.2"}, []string{"172.25.0.0/24", "10.20.0.0/24", "172.25.0.0/24", "::/0"},
		[]string{"0.0.0.0/0", "::/0", "fd7a:115c:a1e0::2/128", "100.64.0.2/32", "192.168.5.2/32", "10.20.0.0/24", "10.10.1.2/32", "2001:db8:1::/64", "bad", "10.0.0.1/24"})
	want := []PeerRoute{{"10.20.0.0/24", true}, {"172.25.0.0/24", true}, {"10.10.1.2/32", false}, {"2001:db8:1::/64", false}}
	if !slices.Equal(got, want) {
		t.Fatalf("unexpected subnet list %v", got)
	}
}
func TestBranchSubnets(t *testing.T) {
	c := base(t)
	c.Peers[0].Extra = []string{"10.60.6.0/24", "10.60.8.0/24"}
	if e := check(c, ""); e != nil {
		t.Fatal(e)
	}
	n, f := render(c, "fixture")
	if !slices.Equal(published(c), []string{"10.60.2.0/24", "10.60.6.0/24", "10.60.8.0/24", "192.168.1.0/24"}) || !strings.Contains(n, "list allowed_ips '10.60.8.0/24'") || !strings.Contains(f, "list dest_ip '10.60.6.0/24'") {
		t.Fatal("missing subnet")
	}
	if verifyAccepted(c, []string{"10.60.8.0/24"}) == nil || verifyRoutes(Config{}, c, []string{"10.60.6.0/24 dev other"}) == nil {
		t.Fatal("conflicting route allowed")
	}
	c.Peers[0].Extra = append(c.Peers[0].Extra, "10.60.8.128/25")
	if check(c, "") == nil {
		t.Fatal("overlapping extras")
	}
	c.Peers[0].Extra = make([]string, 512)
	if check(c, "") == nil {
		t.Fatal("allowed over-limit prefix count")
	}
}

func TestLegacyPeerWarnings(t *testing.T) {
	center := base(t)
	empty := center
	empty.Peers = []Peer{}
	stale := empty
	stale.Enabled = false
	stale.Direct = true
	direct := center
	direct.Direct = true
	oneWay := center
	oneWay.Mesh = false
	for _, tc := range []struct {
		name      string
		old, next Config
		migrate   bool
	}{
		{"disabled empty direct", stale, empty, false},
		{"first peer", stale, center, false},
		{"last peer removed", direct, empty, false},
		{"all peers replaced", direct, base(t), false},
		{"direct peer retained", direct, center, true},
		{"one way peer retained", oneWay, center, true},
		{"already centered", center, center, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := State{Config: tc.old, Zones: []string{"lan"}, LAN: []string{center.LAN}, TS: Tail{Ready: true, Running: true, SNAT: true, IP: "100.64.0.1"}, Forward: true, Routes: []string{"192.168.1.0/24 dev br-lan"}}
			p, err := plan(s, tc.next)
			if err != nil {
				t.Fatal(err)
			}
			steps := strings.Join(p.Steps, "\n")
			if strings.Contains(steps, "旧模式迁移") != tc.migrate || strings.Contains(steps, "各分支回程路由") != (len(tc.next.Peers) > 0) {
				t.Fatalf("unexpected branch instructions: %s", steps)
			}
			if strings.Contains(string(encode(Saved{Config: tc.next})), `"direct"`) {
				t.Fatal("obsolete direct flag persisted")
			}
		})
	}
	if check(direct, "") == nil {
		t.Fatal("explicit direct mode accepted")
	}
}
