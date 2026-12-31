package services

import (
	"net/netip"
	"os"
	"strings"
	"testing"
)

func TestAllow(t *testing.T) {
	setupPeople(t)
	t.Cleanup(func() { allowed.Store(nil) })
	ip := netip.MustParseAddr
	cloudflare := Allow().Builtin["cloudflare"]
	edge, home := ip("173.245.48.9"), ip("203.0.113.5")

	if !Allowed(home) {
		t.Fatal("everyone gets in until the owner picks a CDN")
	}
	if err := AllowSet("cloudflare", cloudflare, home); err == nil || !Allowed(home) {
		t.Fatal("a list that locks the owner out must be refused", err)
	}
	if err := AllowSet("cloudflare", cloudflare, edge); err != nil {
		t.Fatal(err)
	}
	if err := LoadAllow(); err != nil { // from disk
		t.Fatal(err)
	}
	if Allowed(home) || !Allowed(edge) || !Allowed(ip("127.0.0.1")) || !Allowed(ip("2606:4700::1")) {
		t.Fatal("wrong visitors get in")
	}
	if err := AllowSet("custom", "203.0.113.0/24 # home\n2001:db8::1", home); err != nil || !Allowed(home) || Allowed(edge) {
		t.Fatal("custom list", err)
	}
	for _, bad := range []string{"", "# only a comment", "1.2.3.4/33", "example.com"} {
		if AllowSet("custom", bad, home) == nil {
			t.Errorf("%q must be refused", bad)
		}
	}
	if err := AllowSet("", "", edge); err != nil || !Allowed(edge) {
		t.Fatal(err)
	}
	if _, err := os.Stat(rangesPath("custom")); err != nil {
		t.Fatal("turning it off must keep the edited list", err)
	}
}

func TestBuiltinRanges(t *testing.T) {
	setupPeople(t)
	for mode, text := range Allow().Builtin {
		if mode == "custom" {
			continue
		}
		if _, err := parseRanges(text); err != nil || !strings.Contains(text, ":") {
			t.Errorf("%s: %v", mode, err)
		}
	}
}
