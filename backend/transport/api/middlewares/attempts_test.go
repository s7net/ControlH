package middlewares

import (
	"net/http/httptest"
	"testing"

	"github.com/gofiber/fiber/v2"
)

func TestVisitor(t *testing.T) {
	for _, c := range [][3]string{
		{"203.0.113.5", "1.1.1.1", "203.0.113.5"}, // direct: the header is a claim
		{"127.0.0.1", "", "127.0.0.1"},
		{"127.0.0.1", "6.6.6.6, 198.51.100.7", "198.51.100.7"},
		{"127.0.0.1", "nonsense", "127.0.0.1"},
		{"172.17.0.1", "9.9.9.9, 198.51.100.7, 10.0.0.2", "198.51.100.7"},
	} {
		if got := visitor(c[0], c[1]); got != c[2] {
			t.Errorf("visitor(%q, %q) = %q, want %q", c[0], c[1], got, c[2])
		}
	}
}

func TestAttemptsCountsFailuresOnly(t *testing.T) {
	app := fiber.New()
	limit := Attempts(2, true)
	app.Post("/ok", limit, func(c *fiber.Ctx) error { return c.SendStatus(200) })
	app.Post("/bad", limit, func(c *fiber.Ctx) error { return c.SendStatus(401) })
	for i, step := range []struct {
		path string
		want int
	}{{"/ok", 200}, {"/ok", 200}, {"/ok", 200}, {"/bad", 401}, {"/bad", 401}, {"/ok", 429}} {
		res, err := app.Test(httptest.NewRequest("POST", step.path, nil))
		if err != nil || res.StatusCode != step.want {
			t.Fatalf("step %d %s: %v %v, want %d", i, step.path, res.StatusCode, err, step.want)
		}
	}
}

func TestEdge(t *testing.T) {
	for _, c := range []struct {
		peer, forwarded string
		here            bool
		want            string
	}{
		{"203.0.113.5", "", false, "203.0.113.5"},
		{"203.0.113.5", "173.245.48.9", false, "203.0.113.5"}, // a made-up header
		{"198.51.100.1", "", true, "::1"},                     // this machine
		{"127.0.0.1", "8.8.8.8", true, "8.8.8.8"},             // a reverse proxy on this machine
		{"198.51.100.1", "8.8.8.8, 173.245.48.9", true, "173.245.48.9"},
		{"172.17.0.2", "8.8.8.8", false, "8.8.8.8"}, // one in a container
	} {
		if got := edge(c.peer, c.forwarded, c.here).String(); got != c.want {
			t.Errorf("%+v: got %s", c, got)
		}
	}
}
