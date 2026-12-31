package accounts

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestKeepPassword(t *testing.T) {
	const saved = "socks5://bob:p%40ss@1.2.3.4:1080"
	for _, c := range [][2]string{
		{"http://bob:***@5.6.7.8:8080", "http://bob:p%40ss@5.6.7.8:8080"}, // only the rest changed
		{"socks5://bob:new@1.2.3.4:1080", "socks5://bob:new@1.2.3.4:1080"},
		{"socks5://1.2.3.4:1080", "socks5://1.2.3.4:1080"}, // no login any more
		{"", ""},
	} {
		if got := keepPassword(c[0], saved); got != c[1] {
			t.Errorf("%q: got %q", c[0], got)
		}
	}
}

func TestTryGoesThroughTheProxy(t *testing.T) {
	var login string
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Host == "hetzner.test" {
			login = r.Header.Get("Proxy-Authorization")
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusForbidden) // the exit IP check
	}))
	defer proxy.Close()
	host := strings.TrimPrefix(proxy.URL, "http://")
	s, err := New("", "", "http://hetzner.test/v1", "")
	if err != nil {
		t.Fatal(err)
	}
	s.accounts = []Account{{ID: "a", Name: "A", Token: "t", Proxy: "http://bob:secret@" + host}}
	r, err := s.Try(context.Background(), "a", "", "http://bob:***@"+host)
	if err != nil || !r.ProxyOK || r.APIStatus != http.StatusUnauthorized || login != "Basic Ym9iOnNlY3JldA==" {
		t.Fatalf("%+v %v %q", r, err, login)
	}
	if s.accounts[0].Proxy != "http://bob:secret@"+host {
		t.Fatal("a test must not change the project")
	}
	if _, err := s.Try(context.Background(), "nope", "", ""); err == nil {
		t.Fatal("unknown project accepted")
	}
}
