package middlewares

import (
	"strings"

	"github.com/gofiber/fiber/v2"

	"hector/backend/services"
)

// Auth requires a valid session token: `Authorization: Bearer <token>`.
func Auth(c *fiber.Ctx) error {
	header := c.Get(fiber.HeaderAuthorization)
	token, ok := strings.CutPrefix(header, "Bearer ")
	if !ok || strings.TrimSpace(token) == "" {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
			"message": "Sign in required",
			"code":    "session",
		})
	}
	who, err := services.CheckToken(strings.TrimSpace(token))
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
			"message": "Session expired",
			"code":    "session",
		})
	}
	c.Locals("who", who)
	return c.Next()
}

// Who is the signed-in user. Only valid after Auth.
func Who(c *fiber.Ctx) services.Identity {
	who, _ := c.Locals("who").(services.Identity)
	return who
}

func forbidden(c *fiber.Ctx) error {
	return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"message": services.ErrForbidden.Error(), "code": "forbidden"})
}

// Owner keeps limited admins out of projects, users and keys.
func Owner(c *fiber.Ctx) error {
	if !Who(c).Owner {
		return forbidden(c)
	}
	return c.Next()
}

// ProjectID is the project a request is about.
func ProjectID(c *fiber.Ctx) string {
	if id := strings.TrimSpace(c.Get("X-Account-Id")); id != "" {
		return id
	}
	return strings.TrimSpace(c.Query("accountId"))
}

// Project guards every route that reaches Hetzner: a limited admin must name
// one of their projects, and a read-only one may only read.
func Project(c *fiber.Ctx) error {
	who := Who(c)
	if who.Owner {
		return c.Next()
	}
	if !who.CanSee(ProjectID(c)) || (who.ReadOnly && c.Method() != fiber.MethodGet) {
		return forbidden(c)
	}
	return c.Next()
}
