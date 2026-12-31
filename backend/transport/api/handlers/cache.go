package handlers

import (
	"github.com/gofiber/fiber/v2"

	"hector/backend/services"
)

// CacheGet — GET /api/cache
func CacheGet(c *fiber.Ctx) error { return c.JSON(services.Cache()) }

// CacheClear — DELETE /api/cache
func CacheClear(c *fiber.Ctx) error {
	if err := services.CacheClear(); err != nil {
		return fail(c, err)
	}
	return c.JSON(services.Cache())
}
