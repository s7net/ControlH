package middlewares

import (
	"strings"
	"sync"
	"time"

	"github.com/gofiber/fiber/v2"
)

const attemptsWindow = 10 * time.Minute

// Attempts allows max requests per visitor in 10 minutes. With failedOnly,
// successful requests do not count.
func Attempts(max int, failedOnly bool) fiber.Handler {
	type count struct {
		n     int
		until time.Time
	}
	var mu sync.Mutex
	seen := map[string]*count{}

	return func(c *fiber.Ctx) error {
		// cloned: Fiber reuses the memory behind request strings
		who := strings.Clone(visitor(c.IP(), c.Get(fiber.HeaderXForwardedFor)))
		now := time.Now()

		mu.Lock()
		for k, v := range seen {
			if now.After(v.until) {
				delete(seen, k)
			}
		}
		v := seen[who]
		if v == nil {
			v = &count{until: now.Add(attemptsWindow)}
			seen[who] = v
		}
		// counted before the handler runs, so parallel guesses can't slip by
		v.n++
		blocked := v.n > max
		mu.Unlock()

		if blocked {
			return c.Status(fiber.StatusTooManyRequests).JSON(fiber.Map{
				"message": "Too many attempts. Wait 10 minutes and try again.",
				"code":    "too_many_attempts",
			})
		}
		err := c.Next()
		if failedOnly && err == nil && c.Response().StatusCode() < fiber.StatusBadRequest {
			mu.Lock()
			v.n--
			mu.Unlock()
		}
		return err
	}
}
