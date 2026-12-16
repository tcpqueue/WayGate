package main

import (
	"crypto/sha256"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

func main() {
	data := strings.Repeat("WayGate012345678", 65536)
	digest := fmt.Sprintf("%x", sha256.Sum256([]byte(data)))
	if os.Args[1] == "server" {
		http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			addr, _, _ := net.SplitHostPort(r.RemoteAddr)
			w.Header().Set("X-Lab-Source", addr)
			if r.Method == "POST" {
				h := sha256.New()
				_, e := io.Copy(h, io.LimitReader(r.Body, int64(len(data))+1))
				if e != nil || fmt.Sprintf("%x", h.Sum(nil)) != digest {
					http.Error(w, "upload failed", 400)
					return
				}
			}
			io.WriteString(w, data)
		})
		panic(http.ListenAndServe("10.60.2.2:8082", nil))
	}
	n, _ := strconv.Atoi(os.Args[1])
	gap, _ := strconv.Atoi(os.Args[2])
	c := http.Client{Timeout: 8 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}}
	start := time.Now()
	for i := 1; i <= n; i++ {
		resp, e := c.Post("http://10.60.2.2:8082/", "application/octet-stream", strings.NewReader(data))
		if e != nil {
			panic(e)
		}
		h := sha256.New()
		_, e = io.Copy(h, resp.Body)
		resp.Body.Close()
		if e != nil || resp.StatusCode != 200 || fmt.Sprintf("%x", h.Sum(nil)) != digest || resp.Header.Get("X-Lab-Source") != "100.64.0.2" {
			panic("TCP data or source source mismatch")
		}
		if i == 1 || i%50 == 0 || i == n {
			fmt.Printf("HTTP %d/%d passed; %d MiB each way, source 100.64.0.2, elapsed %s\n", i, n, i, time.Since(start))
		}
		time.Sleep(time.Duration(gap) * time.Millisecond)
	}
}
