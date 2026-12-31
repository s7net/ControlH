package handlers

import (
	"github.com/gofiber/fiber/v2"

	"hector/backend/services"
	"hector/backend/transport/api/middlewares"
)

// AllowGet — GET /api/allow (owner)
func AllowGet(c *fiber.Ctx) error { return c.JSON(services.Allow()) }

// AllowSet — PUT /api/allow (owner)
func AllowSet(c *fiber.Ctx) error {
	var req struct {
		Mode   string `json:"mode"`
		Ranges string `json:"ranges"`
	}
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	return done(c, services.AllowSet(req.Mode, req.Ranges, middlewares.Edge(c)))
}

// TLSGet — GET /api/tls (owner)
func TLSGet(c *fiber.Ctx) error { return c.JSON(services.TLS()) }

// TLSSet — PUT /api/tls (owner)
func TLSSet(c *fiber.Ctx) error {
	var req struct {
		services.TLSConfig
		Cert string `json:"cert"`
		Key  string `json:"key"`
	}
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	return done(c, services.TLSSet(req.TLSConfig, req.Cert, req.Key))
}
