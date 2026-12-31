package services

import (
	"net/netip"
	"strings"
	"testing"
)

func TestAllow(t *testing.T) {
	setupPeople(t)
	t.Cleanup(func() { allowed.Store(nil) })
	ip := netip.MustParseAddr
	edge, home := ip("173.245.48.9"), ip("203.0.113.5")
	set := func(mode, text string) error {
		if err := AllowSet(mode, text); err != nil {
			return err
		}
		return LoadAllow() // as at the next start
	}

	if err := LoadAllow(); err != nil || !Allowed(home) {
		t.Fatal("everyone gets in until the owner picks a CDN", err)
	}
	if err := set("cloudflare", Ranges("cloudflare")); err != nil {
		t.Fatal(err)
	}
	if Allowed(home) || !Allowed(edge) || !Allowed(ip("127.0.0.1")) || !Allowed(ip("2606:4700::1")) {
		t.Fatal("wrong visitors get in")
	}
	if err := set("custom", "203.0.113.0/24 # home\n2001:db8::1"); err != nil || !Allowed(home) || Allowed(edge) {
		t.Fatal("custom list", err)
	}
	for _, bad := range []string{"", "# only a comment", "1.2.3.4/33", "example.com"} {
		if AllowSet("custom", bad) == nil {
			t.Errorf("%q must be refused", bad)
		}
	}
	if AllowSet("../x", "1.2.3.4") == nil {
		t.Error("unknown choice accepted")
	}
	if err := LoadAllow(); err != nil || !Allowed(home) {
		t.Fatal("a refused list must change nothing", err)
	}
	// an edited list stays, an emptied one goes back to the built-in list
	if err := set("fastly", "203.0.113.5"); err != nil || strings.TrimSpace(Ranges("fastly")) != "203.0.113.5" {
		t.Fatal(err)
	}
	if err := set("fastly", "\n"); err != nil || strings.TrimSpace(Ranges("fastly")) != strings.TrimSpace(builtin("fastly")) {
		t.Fatal(err)
	}
}

func TestBuiltinRanges(t *testing.T) {
	for _, mode := range []string{"cloudflare", "fastly", "cloudfront"} {
		text := builtin(mode)
		if _, err := parseRanges(text); err != nil || !strings.Contains(text, ":") {
			t.Errorf("%s: %v", mode, err)
		}
	}
}
