package middlewares

import (
	"net/netip"
	"strings"

	"github.com/gofiber/fiber/v2"

	"hector/backend/services"
)

func parseIP(s string) netip.Addr {
	ip, _ := netip.ParseAddr(strings.TrimSpace(s))
	return ip.Unmap()
}

func local(ip netip.Addr) bool { return ip.IsLoopback() || ip.IsPrivate() }

// hops lists who passed the request on, nearest first: the connection itself,
// then X-Forwarded-For from its end. Every proxy appends the address it saw,
// so an entry is only as good as the hop before it.
func hops(peer, forwarded string) []netip.Addr {
	out := []netip.Addr{parseIP(peer)}
	parts := strings.Split(forwarded, ",")
	for i := len(parts) - 1; i >= 0; i-- {
		ip := parseIP(parts[i])
		if !ip.IsValid() {
			break
		}
		out = append(out, ip)
	}
	return out
}

// firstBeyond is the nearest hop that is not a trusted proxy.
func firstBeyond(list []netip.Addr, trusted func(netip.Addr) bool) netip.Addr {
	for i, ip := range list {
		if i == len(list)-1 || !trusted(ip) {
			return ip
		}
	}
	return netip.Addr{}
}

// Edge is where a request enters this server's network: the CDN, or the
// visitor when there is none. A reverse proxy next to the panel is skipped.
func Edge(c *fiber.Ctx) netip.Addr {
	peer := parseIP(c.IP())
	if peer.IsValid() && peer.String() == parseIP(c.Context().LocalIP().String()).String() {
		return netip.IPv6Loopback() // this machine calling its own address
	}
	return firstBeyond(hops(c.IP(), c.Get(fiber.HeaderXForwardedFor)), local)
}

// visitor is the person's own address, behind the CDN as well.
func visitor(peer, forwarded string) string {
	return firstBeyond(hops(peer, forwarded), func(ip netip.Addr) bool { return local(ip) || services.IsCDN(ip) }).String()
}

// AllowedOnly turns away everyone who does not come through the chosen CDN.
func AllowedOnly(c *fiber.Ctx) error {
	if services.Allowed(Edge(c)) {
		return c.Next()
	}
	c.Context().SetConnectionClose()
	return c.Status(fiber.StatusForbidden).SendString("Forbidden")
}

// ToHTTPS moves browsers from the plain port to HTTPS once that is on. A
// reverse proxy or a tool on this machine keeps using plain HTTP.
func ToHTTPS(c *fiber.Ctx) error {
	port := services.TLSPort()
	if port == 0 || c.Context().IsTLS() || local(parseIP(c.IP())) || Edge(c).IsLoopback() {
		return c.Next()
	}
	if c.Method() != fiber.MethodGet {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"message": "Open the panel over HTTPS", "code": "https"})
	}
	return c.Redirect(services.HTTPSURL(string(c.Request().Host()), c.OriginalURL(), port))
}
