package handlers

import (
	"github.com/gofiber/fiber/v2"

	"hector/backend/services"
)

// Fleet — GET /api/fleet?fresh=1, or ?last=1 for what is known without asking Hetzner
func Fleet(c *fiber.Ctx) error {
	if c.Query("last") == "1" {
		return c.JSON(services.LastFleet(accountID(c)))
	}
	fresh := c.Query("fresh") == "1"
	fleet, err := services.Fleet(c.Context(), accountID(c), fresh)
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(fleet)
}
