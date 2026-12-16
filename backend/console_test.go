package main

import (
	"errors"
	"os"
	"slices"
	"testing"
)

func managedLab() State {
	return State{TS: Tail{Running: true, Ready: true, SNAT: true, Routes: []string{"10.60.2.0/24", "172.28.0.0/24"}}, Config: Config{Enabled: true, Address: "10.10.0.1/24", LAN: "192.168.1.0/24", Port: 51820, Peers: []Peer{{CIDR: "10.60.2.0/24", Publish: true}}}, Forward: true}
}
func TestRouteOwnership(t *testing.T) {
	s := managedLab()
	for _, r := range []string{"10.60.2.0/24", "10.60.0.0/16", "10.60.2.0/25", "10.10.0.1/32", "0.0.0.0/0", "::/0", "100.64.0.1/32", "fd7a:115c:a1e0::/48", "192.168.1.1/24", "--ssh"} {
		if _, e := nodeChanges(s, ConsoleRequest{Action: "routes", Routes: []string{r}}); e == nil {
			t.Fatal(r)
		}
	}
	a, e := nodeChanges(s, ConsoleRequest{Action: "routes", Routes: []string{"192.168.1.0/24", "fd01::/64"}})
	if e != nil || !slices.Equal(a, []string{"--advertise-routes=10.60.2.0/24,192.168.1.0/24,fd01::/64"}) {
		t.Fatal(a, e)
	}
	s.Config.Mesh = true
	a, e = nodeChanges(s, ConsoleRequest{Action: "routes"})
	if e != nil || a[0] != "--advertise-routes=10.60.2.0/24,192.168.1.0/24" {
		t.Fatal(a, e)
	}
}
func TestExitAndPolicy(t *testing.T) {
	s := managedLab()
	s.TS.Devices = []Device{{IP: "100.64.1.9", ExitNodeOption: true}}
	a, e := nodeChanges(s, ConsoleRequest{Action: "exit", Exit: "100.64.1.9", LAN: true})
	if e != nil || !slices.Contains(a, "--exit-node-allow-lan-access=true") {
		t.Fatal(a, e)
	}
	s.Config.Mesh = true
	for _, q := range []ConsoleRequest{{Action: "exit", Offer: true}, {Action: "exit", Exit: "100.64.0.5"}, {Action: "policy", Filter: "off"}, {Action: "policy", Filter: "on", SNAT: true}, {Action: "policy", Filter: "off", SNAT: true, Relay: "51820"}, {Action: "policy", Filter: "off", SNAT: true, Shields: true}} {
		if _, e := nodeChanges(s, q); e == nil {
			t.Fatal(q)
		}
	}
	s.Config = Config{}
	a, e = nodeChanges(s, ConsoleRequest{Action: "policy", Filter: "on", Web: true, SSH: true, Relay: "40000"})
	if e != nil || !slices.Equal(a, []string{"--snat-subnet-routes=false", "--ssh=true", "--webclient=true", "--relay-server-port=40000", "--netfilter-mode=on"}) {
		t.Fatal(a, e)
	}
}
func TestFirewallOwnership(t *testing.T) {
	base := "config rule 'wayg_f0'\n option device 'tailscale0'\n"
	if tailBinding(base, "") || !tailBinding(base+zoneBlock, "") || !tailBinding("", "config interface 'x'\n option device 'tailscale0'") {
		t.Fatal("binding detection")
	}
	for _, extra := range []string{"", wanBlock} {
		result, e := removeZone(base + zoneBlock + extra)
		if e != nil || len(result) == 0 || tailBinding(result, "") {
			t.Fatal(result, e)
		}
	}
	if _, e := removeZone(base + zoneBlock + " option extra 'external'\n"); e == nil {
		t.Fatal("removed changed section")
	}
}
func TestConsoleRollback(t *testing.T) {
	f := t.TempDir() + "/config"
	if e := os.WriteFile(f, []byte("original"), 0600); e != nil {
		t.Fatal(e)
	}
	edits := []edit{{f, []byte("original"), []byte("changed")}}
	restored := false
	e := commitEdits(edits, func() error { return errors.New("reload failed") }, func() error { restored = true; return nil })
	if e == nil || !restored || string(get(f)) != "original" {
		t.Fatal(e)
	}
	edits[0].before = []byte("stale")
	if commitEdits(edits, func() error { return nil }, func() error { return nil }) == nil {
		t.Fatal("stale update")
	}
}

func TestInitRoundTrip(t *testing.T) {
	const original = "start_service() {\n  procd_close_instance\n}\n"
	data, e := initOptions(original, true, 1380)
	if e != nil || !mtuLine.MatchString(data) {
		t.Fatal(e, data)
	}
	restored, e := initOptions(data, false, 0)
	if e != nil || restored != original {
		t.Fatal(e, restored)
	}
	for _, mtu := range []int{-1, 1200, 10000} {
		if _, e := initOptions(original, true, mtu); e == nil {
			t.Fatal(mtu)
		}
	}
	if _, e := initOptions("export GOGC=90\n"+original, true, 0); e == nil {
		t.Fatal("overwrote foreign options")
	}
}
