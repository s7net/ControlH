package services

import (
	"embed"
	"errors"
	"fmt"
	"net/netip"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
)

// The panel can answer only visitors that come through a CDN. Each choice has
// its IP ranges in data/ip-ranges/<choice>.txt, one per line, so they can be
// edited in the panel or by hand (then restart). data/allow-only holds the
// choice; without that file everyone gets through.

//go:embed ranges/*.txt
var builtinRanges embed.FS

// AllowModes are the choices in the order the panel shows them.
var AllowModes = []string{"cloudflare", "fastly", "cloudfront", "custom"}

var ErrAllowInput = errors.New("wrong IP range")

type allowList struct {
	mode   string
	ranges []netip.Prefix
}

var (
	allowMu sync.Mutex
	allowed atomic.Pointer[allowList] // nil = everyone
)

func rangesPath(mode string) string { return dataPath(filepath.Join("ip-ranges", mode+".txt")) }

// parseRanges reads one range or address per line; # starts a comment.
func parseRanges(text string) ([]netip.Prefix, error) {
	var out []netip.Prefix
	for i, line := range strings.Split(text, "\n") {
		line, _, _ = strings.Cut(line, "#")
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		p, err := netip.ParsePrefix(line)
		if err != nil {
			ip, err := netip.ParseAddr(line)
			if err != nil || ip.Zone() != "" {
				return nil, fmt.Errorf("%w on line %d: %q", ErrAllowInput, i+1, line)
			}
			ip = ip.Unmap()
			p = netip.PrefixFrom(ip, ip.BitLen())
		}
		out = append(out, p.Masked())
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("%w: add at least one", ErrAllowInput)
	}
	return out, nil
}

// LoadAllow reads the saved choice at start.
func LoadAllow() error {
	allowMu.Lock()
	defer allowMu.Unlock()
	allowed.Store(nil)
	raw, err := os.ReadFile(dataPath("allow-only"))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("read allow-only file: %w", err)
	}
	mode := strings.TrimSpace(string(raw))
	if !slices.Contains(AllowModes, mode) {
		return fmt.Errorf("allow-only file: unknown choice %q", mode)
	}
	text, err := os.ReadFile(rangesPath(mode))
	if err != nil {
		return fmt.Errorf("read IP ranges: %w", err)
	}
	ranges, err := parseRanges(string(text))
	if err != nil {
		return fmt.Errorf("%s: %w", rangesPath(mode), err)
	}
	allowed.Store(&allowList{mode, ranges})
	return nil
}

// AllowInfo is what the owner sees: the choice and every list.
type AllowInfo struct {
	Mode    string            `json:"mode"`
	Ranges  map[string]string `json:"ranges"`
	Builtin map[string]string `json:"builtin"`
}

func Allow() AllowInfo {
	info := AllowInfo{Ranges: map[string]string{}, Builtin: map[string]string{}}
	if a := allowed.Load(); a != nil {
		info.Mode = a.mode
	}
	for _, mode := range AllowModes {
		builtin, _ := builtinRanges.ReadFile("ranges/" + mode + ".txt") // custom has none
		info.Builtin[mode] = string(builtin)
		info.Ranges[mode] = string(builtin)
		if saved, err := os.ReadFile(rangesPath(mode)); err == nil {
			info.Ranges[mode] = string(saved)
		}
	}
	return info
}

// AllowSet saves a choice and its ranges; "" lets everyone in. from is where
// the owner is right now: a list that would lock them out is refused.
func AllowSet(mode, text string, from netip.Addr) error {
	allowMu.Lock()
	defer allowMu.Unlock()
	if mode == "" {
		if err := os.Remove(dataPath("allow-only")); err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("remove allow-only file: %w", err)
		}
		allowed.Store(nil)
		return nil
	}
	if !slices.Contains(AllowModes, mode) {
		return ErrBadRequest
	}
	ranges, err := parseRanges(text)
	if err != nil {
		return err
	}
	next := &allowList{mode, ranges}
	if !next.has(from) {
		return fmt.Errorf("%w: you reach the panel from %s, which is not in this list, so you would lock yourself out. Open the panel through the CDN's address, then save", ErrAllowInput, from)
	}
	if err := os.MkdirAll(filepath.Dir(rangesPath(mode)), 0o700); err != nil {
		return fmt.Errorf("create IP ranges folder: %w", err)
	}
	// the list first: the choice must never point at a missing file
	for _, f := range [][2]string{{rangesPath(mode), text}, {dataPath("allow-only"), mode}} {
		if err := os.WriteFile(f[0]+".tmp", []byte(strings.TrimSpace(f[1])+"\n"), 0o600); err != nil {
			return fmt.Errorf("write IP ranges: %w", err)
		}
		if err := os.Rename(f[0]+".tmp", f[0]); err != nil {
			return fmt.Errorf("replace IP ranges: %w", err)
		}
	}
	allowed.Store(next)
	return nil
}

// has lets this machine through always: health checks and SSH tunnels.
func (a *allowList) has(ip netip.Addr) bool {
	return ip.IsLoopback() || slices.ContainsFunc(a.ranges, func(p netip.Prefix) bool { return p.Contains(ip) })
}

// Allowed reports whether a visitor from this address may use the panel.
func Allowed(ip netip.Addr) bool {
	a := allowed.Load()
	return a == nil || a.has(ip)
}

// IsCDN reports whether the address is in the active list.
func IsCDN(ip netip.Addr) bool {
	a := allowed.Load()
	return a != nil && a.has(ip)
}
