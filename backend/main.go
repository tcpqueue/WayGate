package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"syscall"
)

type Request struct {
	Revision string `json:"revision"`
	Config   Config `json:"config"`
}

func dispatch(method, payload string) (any, error) {
	if method == "recover" {
		return "已恢复", recoverPending()
	}
	s, b, e := load()
	if e != nil {
		return nil, e
	}
	if method == "status" {
		s.Table52 = map[string][]string{}
		for _, af := range []string{"4", "6"} {
			if rows, err := run("ip", "-"+af, "route", "show", "table", "52"); err == nil {
				s.Table52[af] = splitRoutes(rows)
			}
		}
		for _, bin := range []string{"/usr/libexec/ip-full", "/usr/libexec/ip-tiny"} {
			if _, err := os.Stat(bin); err == nil {
				s.RoutesJSON = true
			}
		}
		return s, nil
	}
	switch method {
	case "console":
		var q ConsoleRequest
		if json.Unmarshal([]byte(payload), &q) != nil {
			return nil, fmt.Errorf("参数无效")
		}
		return console(s, q)
	case "join", "settings", "ping", "netcheck", "pause", "resume":
		var q ClientOptions
		if json.Unmarshal([]byte(payload), &q) != nil {
			return nil, fmt.Errorf("客户端参数有误")
		}
		return client(s, q, method)
	}
	var req Request
	d := json.NewDecoder(bytes.NewBufferString(payload))
	d.DisallowUnknownFields()
	if d.Decode(&req) != nil || req.Revision != s.Revision {
		return nil, fmt.Errorf("配置已更新或参数无效，请刷新页面")
	}
	if method == "rollback" {
		if e = undo(s, b); e != nil {
			return nil, e
		}
		return "ok", nil
	}
	p, e := preflight(s, req.Config)
	if e != nil {
		return nil, e
	}
	switch method {
	case "plan":
		return p, nil
	case "apply":
		if e = apply(s, b, req.Config, p); e != nil {
			return nil, e
		}
		return "ok", nil
	}
	return nil, fmt.Errorf("无此方法")
}
func execute() (any, error) {
	os.Setenv("PATH", "/usr/sbin:/usr/bin:/sbin:/bin")
	syscall.Umask(0077)
	if err := os.MkdirAll(home, 0700); err != nil {
		return nil, err
	}
	f, err := os.OpenFile(home+"/lock", os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	if syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		return nil, fmt.Errorf("正在执行其他操作，请稍后重试")
	}
	if len(os.Args) == 2 && os.Args[1] == "cleanup-direct" {
		return cleanupDirect()
	}
	if len(os.Args) == 2 && os.Args[1] == "migrate-disabled" {
		return migrateDisabled()
	}
	if len(os.Args) == 2 && os.Args[1] == "recover" {
		return dispatch("recover", "")
	}
	if len(os.Args) != 3 || os.Args[1] != "call" || os.Args[2] == "recover" {
		return nil, fmt.Errorf("无效调用")
	}
	var input struct {
		Payload string `json:"payload"`
	}
	if os.Args[2] != "status" {
		if json.NewDecoder(io.LimitReader(os.Stdin, 262144)).Decode(&input) != nil {
			return nil, fmt.Errorf("请求格式错误")
		}
	}
	return dispatch(os.Args[2], input.Payload)
}
func main() {
	if len(os.Args) == 3 && os.Args[1] == "call" && os.Args[2] == "tunnel" {
		_ = json.NewEncoder(os.Stdout).Encode(map[string]any{"data": tunnelInfo()})
		return
	}
	if len(os.Args) == 2 && os.Args[1] == "list" {
		fmt.Println(`{"tunnel":{},"status":{},"console":{"payload":""},"plan":{"payload":""},"apply":{"payload":""},"rollback":{"payload":""},"join":{"payload":""},"settings":{"payload":""},"ping":{"payload":""},"netcheck":{"payload":""},"pause":{"payload":""},"resume":{"payload":""}}`)
		return
	}
	data, e := execute()
	if e != nil {
		_ = json.NewEncoder(os.Stdout).Encode(map[string]string{"error": e.Error()})
		if len(os.Args) == 2 {
			os.Exit(1)
		}
		return
	}
	_ = json.NewEncoder(os.Stdout).Encode(map[string]any{"data": data})
}
