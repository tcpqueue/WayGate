package main

import (
	"encoding/json"
	"net"
	"os"
	"strconv"
	"strings"
)

// Keep interface polling independent of UCI, configuration locks and peer data.
type tunnelStatus struct {
	Present, Up, Online, Known bool
	MTU                        int
	RX, TX                     *uint64
	Addresses                  []string
}

func counter(name string) *uint64 {
	b, e := os.ReadFile("/sys/class/net/tailscale0/statistics/" + name + "_bytes")
	if e != nil {
		return nil
	}
	n, e := strconv.ParseUint(strings.TrimSpace(string(b)), 10, 64)
	if e != nil {
		return nil
	}
	return &n
}
func tunnelInfo() tunnelStatus {
	s := tunnelStatus{}
	if dev, e := net.InterfaceByName("tailscale0"); e == nil {
		s.Present = true
		s.Up = dev.Flags&net.FlagUp != 0
		s.MTU = dev.MTU
		s.RX = counter("rx")
		s.TX = counter("tx")
		addrs, _ := dev.Addrs()
		for _, a := range addrs {
			s.Addresses = append(s.Addresses, a.String())
		}
	}
	var t struct {
		BackendState string
		Self         struct{ Online bool }
	}
	if out, e := run("tailscale", "status", "--json", "--peers=false"); e == nil && json.Unmarshal([]byte(out), &t) == nil && t.BackendState != "" {
		s.Known = true
		s.Online = s.Up && t.BackendState == "Running" && t.Self.Online
	}
	return s
}
