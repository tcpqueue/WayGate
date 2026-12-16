package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/netip"
	"os"
	"os/exec"
	"slices"
	"strings"
	"time"
)

func render(c Config, key string) (string, string) {
	var n, f strings.Builder
	if c.Enabled {
		fmt.Fprintf(&n, "\nconfig interface 'wgway'\n option proto 'wireguard'\n option private_key '%s'\n option listen_port '%d'\n list addresses '%s'\n option mtu '%d'\n", key, c.Port, c.Address, c.MTU)

		if mesh(c) {
			fmt.Fprintf(&n, "\nconfig route 'wayg_nodes'\n option interface 'loopback'\n option target '%s'\n option type 'unreachable'\n option metric '42760'\n", tailRange)
		}
		if mesh(c) && c.Summary {
			fmt.Fprintf(&n, "\nconfig route 'wayg_summary'\n option interface 'loopback'\n option target '%s'\n option type 'unreachable'\n option metric '42760'\n", c.Pool)
		}
		for i, p := range c.Peers {
			fmt.Fprintf(&n, "\nconfig wireguard_wgway 'wayg_p%d'\n option description '%s'\n option public_key '%s'\n option route_allowed_ips '1'\n list allowed_ips '%s/32'\n", i, p.Name, p.Key, p.IP)
			for _, d := range p.subnets() {
				fmt.Fprintf(&n, " list allowed_ips '%s'\n", d)
			}
		}
	}
	for i, r := range c.Static {
		fmt.Fprintf(&n, "\nconfig route 'wayg_r%d'\n option interface 'lan'\n option target '%s'\n option gateway '%s'\n", i, r.CIDR, r.Gateway)
	}
	if c.Enabled {
		f.WriteString("\nconfig zone 'wayg_zone'\n option name 'wgate'\n list device 'wgway'\n option input 'REJECT'\n option output 'ACCEPT'\n option forward 'REJECT'\n option mtu_fix '1'\n")
		f.WriteString(meshRules(c))
		if c.WAN != "closed" {
			fmt.Fprintf(&f, "\nconfig rule 'wayg_input'\n option name 'WayGate-WireGuard'\n option src '%s'\n option proto 'udp'\n option dest_port '%d'\n option family '%s'\n option target 'ACCEPT'\n", c.Zone, c.Port, c.WAN)
		}
	}
	return n.String(), f.String()
}
func stage(b Bundle, c Config) (Bundle, error) {
	dir, e := os.MkdirTemp("/tmp", "waygate-")
	if e != nil {
		return b, e
	}
	defer os.RemoveAll(dir)
	if e = atomic(dir+"/network", b.Net); e != nil {
		return b, e
	}
	if e = atomic(dir+"/firewall", b.FW); e != nil {
		return b, e
	}
	_, sections, _, e := inventory(dir)
	if e != nil {
		return b, e
	}
	k := ""
	if b.Data != nil {
		var saved Saved
		if json.Unmarshal(b.Data, &saved) != nil {
			return b, fmt.Errorf("托管记录无效")
		}
		k = saved.DormantKey
		if k == "" {
			k, e = run("uci", "-c", dir, "get", "network.wgway.private_key")
		}
		if e != nil || pubkey(k) == "" {
			return b, fmt.Errorf("现有服务端密钥无效")
		}
	} else {
		k, e = generate()
		if e != nil {
			return b, e
		}
	}
	if len(sections) > 0 {
		if e = os.Mkdir(dir+"/delta", 0700); e != nil {
			return b, e
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		batch := exec.CommandContext(ctx, "uci", "-c", dir, "-t", dir+"/delta", "batch")
		var ops strings.Builder
		for _, name := range sections {
			fmt.Fprintf(&ops, "delete %s\n", name)
		}
		batch.Stdin = strings.NewReader(ops.String())
		if e = batch.Run(); e != nil {
			return b, fmt.Errorf("无法整理暂存配置")
		}
		for _, s := range []string{"network", "firewall"} {
			if _, e = run("uci", "-c", dir, "-t", dir+"/delta", "commit", s); e != nil {
				return b, e
			}
		}
	}
	n, f := render(c, k)
	for name, extra := range map[string]string{"network": n, "firewall": f} {
		base, err := os.ReadFile(dir + "/" + name)
		if err != nil {
			return b, err
		}
		if e = atomic(dir+"/"+name, append(base, extra...)); e != nil {
			return b, e
		}
	}
	stamp, _, _, e := inventory(dir)
	if e != nil || (stamp == "" && (c.Enabled || len(c.Static) > 0)) {
		return b, fmt.Errorf("暂存区 UCI 校验失败")
	}
	if b.Net, e = os.ReadFile(dir + "/network"); e != nil {
		return b, e
	}
	if b.FW, e = os.ReadFile(dir + "/firewall"); e != nil {
		return b, e
	}
	var orig *Policy
	if mesh(c) && len(b.Include) == 0 {
		var old Saved
		_ = json.Unmarshal(b.Data, &old)
		orig = old.Original
		if orig == nil {
			orig = &Policy{b.TS.SNAT, b.TS.Stateful}
		}
	}
	next := Saved{Config: c, Stamp: stamp, Original: orig}
	if !c.Enabled {
		next.DormantKey = k
	}
	var prev Saved
	_ = json.Unmarshal(b.Data, &prev)
	if mesh(c) {
		if c.LAN == prev.PinnedLAN || (!slices.Contains(published(prev.Config), c.LAN) && slices.Contains(b.TS.Routes, c.LAN)) {
			next.PinnedLAN = c.LAN
		}
	}
	if len(b.Include) > 0 {
		if string(b.Include) != managedRules(prev.Config) {
			return b, fmt.Errorf("接管文件已修改，拒绝覆盖")
		}
		if mesh(prev.Config) != mesh(c) {
			old, newZone := zoneBlock, hubZone()
			if mesh(prev.Config) {
				old, newZone = newZone, old
			}
			base, e := stripZone(string(b.FW), old)
			if e != nil {
				return b, e
			}
			if strings.Contains(string(b.FW), "'wgtail_wan'") {
				newZone += wanBlock
			}
			b.FW = []byte(base + "\n" + newZone)
		}
		b.Include = []byte(managedRules(c))
	}
	b.Data = encode(next)
	return b, nil
}
func noDefault(routes []string) []string {
	a := []string{}
	for _, s := range routes {
		if s != "::/0" && s != "0.0.0.0/0" {
			a = append(a, s)
		}
	}
	slices.Sort(a)
	return a
}
func setTS(t Tail) error {
	args := []string{"set", "--advertise-routes=" + strings.Join(noDefault(t.Routes), ",")}
	active := tail()
	if !active.Ready {
		return fmt.Errorf("无法读取 Tailscale 参数")
	}
	if active.SNAT != t.SNAT || active.Stateful != t.Stateful {
		args = append(args, fmt.Sprintf("--snat-subnet-routes=%t", t.SNAT), fmt.Sprintf("--stateful-filtering=%t", t.Stateful))
	}
	if _, err := run("tailscale", args...); err != nil {
		return err
	}
	s := tail()
	if !s.Ready || !slices.Equal(s.Routes, t.Routes) || s.SNAT != t.SNAT || s.Stateful != t.Stateful {
		return fmt.Errorf("Tailscale 发布结果校验失败")
	}
	return nil
}
func verifyWG(c Config) error     { return verifyN(c, 15) }
func verifyWGOnce(c Config) error { return verifyN(c, 1) }
func verifyN(c Config, tries int) error {
	for i := 0; i < tries; i++ {
		port, e := run("wg", "show", "wgway", "listen-port")
		if (!c.Enabled && e != nil) || (c.Enabled && port == fmt.Sprint(c.Port)) {
			v, _ := run("ip", "-4", "route", "show")
			ok := true
			if c.Enabled {
				addr, ae := run("ip", "-4", "addr", "show", "dev", "wgway")
				link, le := run("ip", "link", "show", "dev", "wgway")
				if ae != nil || le != nil || !strings.Contains(addr, "inet "+c.Address+" ") || !strings.Contains(link, fmt.Sprintf("mtu %d ", c.MTU)) {
					ok = false
				}
				allowed, err := run("wg", "show", "wgway", "allowed-ips")
				if err != nil || len(splitRoutes(allowed)) != len(c.Peers) {
					ok = false
				}
				peerMap := map[string][]string{}
				for _, row := range splitRoutes(allowed) {
					f := strings.Fields(row)
					if len(f) >= 3 {
						peerMap[f[0]] = f
					}
				}
				for _, p := range c.Peers {
					fields := peerMap[p.Key]
					if len(fields) != 3+len(p.Extra) || !slices.Contains(fields, p.IP+"/32") {
						ok = false
					}
					for _, d := range p.subnets() {
						r := strings.TrimSuffix(d, "/32")
						if !slices.Contains(fields, d) || (!strings.Contains("\n"+v, "\n"+r+" dev wgway") && !strings.Contains("\n"+v, "\n"+d+" dev wgway")) {
							ok = false
						}
					}
				}
			}
			for _, r := range c.Static {
				if !strings.Contains("\n"+v, "\n"+strings.TrimSuffix(r.CIDR, "/32")+" via "+r.Gateway) {
					ok = false
				}
			}
			if mesh(c) && !strings.Contains(v, "unreachable "+tailRange) {
				ok = false
			}
			if mesh(c) && c.Summary && !strings.Contains(v, "unreachable "+c.Pool) {
				ok = false
			}
			if ok {
				return nil
			}
		}
		time.Sleep(time.Millisecond * 200)
	}
	return fmt.Errorf("wgway 或系统路由未生效，请检查 netifd、wireguard-tools 与内核模块")
}
func install(b Bundle, changeTS bool) error {
	if len(b.Net) == 0 || len(b.FW) == 0 {
		return fmt.Errorf("快照为空")
	}
	if len(b.Include) > 0 {
		if e := atomic(fwInclude, b.Include); e != nil {
			return e
		}
	}
	if e := atomic(netfile, b.Net); e != nil {
		return e
	}
	if e := atomic(fwfile, b.FW); e != nil {
		return e
	}
	if _, e := run("fw4", "check"); e != nil {
		return fmt.Errorf("fw4 check 校验失败")
	}
	if _, e := run("fw4", "reload"); e != nil {
		return e
	}
	if _, e := run("ubus", "call", "network", "reload"); e != nil {
		return e
	}
	var sv Saved
	if b.Data != nil && json.Unmarshal(b.Data, &sv) != nil {
		return fmt.Errorf("配置读取错误")
	}
	if sv.Config.Enabled && verifyWGOnce(sv.Config) != nil {
		// netifd may not notice a peer-only UCI change on a network reload.
		_, _ = run("ubus", "call", "network.interface.wgway", "renew")
	}
	if e := verifyWG(sv.Config); e != nil {
		if !sv.Config.Enabled {
			return e
		}
		if _, err := run("ifup", "wgway"); err != nil {
			return e
		}
		if err := verifyWG(sv.Config); err != nil {
			return err
		}
	}
	if changeTS {
		if e := setTS(b.TS); e != nil {
			return e
		}
	}
	return atomic(store, b.Data)
}
func transact(before, after Bundle, ts bool, desc string) error {
	if e := busy(); e != nil {
		return e
	}
	now, e := readBundle()
	if e != nil || revision(now) != revision(before) {
		return fmt.Errorf("配置已变化，请刷新重试")
	}
	rec := Record{before, revision(after), ts}
	rec.Before.TS.Devices = nil // Live topology is never part of a rollback.
	if e = atomic(pending, encode(rec)); e != nil {
		return e
	}
	if e = install(after, ts); e == nil {
		e = atomic(last, encode(rec))
	}
	if e != nil {
		restored := install(before, ts)
		logEvent("应用失败 · "+e.Error(), false)
		if restored != nil {
			return fmt.Errorf("%v；恢复不完整，请通过 SSH 检查 pending.json", e)
		}
		_ = os.Remove(pending)
		return fmt.Errorf("%v，已恢复配置", e)
	}
	logEvent(desc, true)
	return os.Remove(pending)
}
func apply(s State, b Bundle, c Config, p Plan) error {
	after, e := stage(b, c)
	if e != nil {
		return e
	}
	// Managed fw4 selects NAT per destination without changing global preferences.
	if !s.Service.FW4Managed && mesh(c) {
		after.TS.SNAT = false
		after.TS.Stateful = false
	} else if !s.Service.FW4Managed && mesh(s.Config) {
		var saved Saved
		_ = json.Unmarshal(b.Data, &saved)
		if saved.Original == nil {
			return fmt.Errorf("缺少变更前的 Tailscale 设置")
		}
		after.TS.SNAT = saved.Original.SNAT
		after.TS.Stateful = saved.Original.Stateful
		if !after.TS.SNAT && len(branches(c)) > 0 {
			return fmt.Errorf("原 Tailscale 未启用 SNAT，请先停用服务，核对发布策略")
		}
	}
	changed := !slices.Equal(noDefault(b.TS.Routes), p.Routes) || after.TS.SNAT != b.TS.SNAT || after.TS.Stateful != b.TS.Stateful
	if changed {
		after.TS.Routes = slices.Clone(p.Routes)
		for _, r := range b.TS.Routes {
			if netip.MustParsePrefix(r).Bits() == 0 {
				after.TS.Routes = append(after.TS.Routes, r)
			}
		}
		slices.Sort(after.TS.Routes)
	}
	return transact(b, after, changed, fmt.Sprintf("应用配置 · %d 个分支 · %d 条发布 · %d 条静态路由", len(c.Peers), len(published(c)), len(c.Static)))
}
func undo(s State, b Bundle) error {

	var rec Record
	if !s.Restore || json.Unmarshal(get(last), &rec) != nil || s.Revision != rec.After {
		return fmt.Errorf("无可用快照或外部配置已变化")
	}
	return transact(b, rec.Before, rec.TouchTS, "恢复上一版配置")
}
func recoverPending() error {
	var rec Record
	if json.Unmarshal(get(pending), &rec) != nil {
		return fmt.Errorf("没有有效的待恢复快照")
	}
	if e := install(rec.Before, rec.TouchTS); e != nil {
		return e
	}
	logEvent("SSH 恢复中断的变更", true)
	return os.Remove(pending)
}

// Offline cleanup for legacy disabled interfaces. Never reload netifd here.
func migrateDisabled() (any, error) {
	s, b, e := load()
	if e != nil {
		return nil, e
	}
	if s.Block != "" || !s.Exists || s.Config.Enabled || s.Running {
		return nil, fmt.Errorf("不能迁移活动或冲突配置")
	}
	disabled, _ := run("uci", "get", "network.wgway.disabled")
	if disabled != "1" {
		return nil, fmt.Errorf("没有可迁移的停用接口")
	}
	after, e := stage(b, s.Config)
	if e != nil {
		return nil, e
	}
	edits := []edit{{store, b.Data, after.Data}, {netfile, b.Net, after.Net}}
	return "已移除停用接口，保留密钥和分支配置", commitMigration(s, after, edits)
}

// CLI only. Preserve the network, private key, and rollback contents.
func cleanupDirect() (any, error) {
	s, b, err := load()
	if err != nil {
		return nil, err
	}
	if s.Block != "" || !s.Exists || len(s.Config.Peers) != 0 {
		return nil, fmt.Errorf("只能在没有分支且托管配置正常时清理直连标记")
	}
	var record, config map[string]json.RawMessage
	if json.Unmarshal(b.Data, &record) != nil || json.Unmarshal(record["Config"], &config) != nil || config == nil {
		return nil, fmt.Errorf("无法读取组网配置")
	}
	if _, ok := config["direct"]; !ok {
		return "没有旧直连标记", nil
	}
	delete(config, "direct")
	record["Config"] = encode(config)
	after := b
	after.Data = encode(record)
	return "已清理旧直连标记", commitMigration(s, after, []edit{{store, b.Data, after.Data}})
}

// Keep an existing rollback valid without reloading network or firewall services.
func commitMigration(s State, after Bundle, edits []edit) error {
	expected := revision(after)
	if s.Restore {
		raw := get(last)
		var rec map[string]json.RawMessage
		var rev string
		if json.Unmarshal(raw, &rec) != nil || json.Unmarshal(rec["After"], &rev) != nil || rev != s.Revision {
			return fmt.Errorf("回滚记录已变化")
		}
		rec["After"] = encode(expected)
		edits = append(edits, edit{last, raw, encode(rec)})
	}
	if e := busy(); e != nil {
		return e
	}
	return commitEdits(edits, func() error {
		updated, _, err := load()
		if err != nil || updated.Block != "" || updated.Public != s.Public || updated.Revision != expected || updated.Restore != s.Restore {
			return fmt.Errorf("迁移校验失败")
		}
		return nil
	}, func() error { return nil })
}
