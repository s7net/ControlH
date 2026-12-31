package handlers

import (
	"strconv"

	"github.com/gofiber/fiber/v2"

	"hector/backend/services"
)

// BotsList — GET /api/bots (owner)
func BotsList(c *fiber.Ctx) error {
	return c.JSON(fiber.Map{"bots": services.Bots()})
}

// BotSave — PUT /api/bots/:kind (owner)
func BotSave(c *fiber.Ctx) error {
	var req struct {
		Token string `json:"token"`
	}
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	return done(c, services.BotSave(c.Context(), c.Params("kind"), req.Token))
}

// BotDelete — DELETE /api/bots/:kind (owner)
func BotDelete(c *fiber.Ctx) error {
	return done(c, services.BotDelete(c.Params("kind")))
}

// BotCode — POST /api/bots/:kind/code (owner)
func BotCode(c *fiber.Ctx) error {
	code, err := services.BotCode(c.Params("kind"))
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(fiber.Map{"code": code})
}

// BotTest — POST /api/bots/:kind/test (owner)
func BotTest(c *fiber.Ctx) error {
	return done(c, services.BotTest(c.Context(), c.Params("kind")))
}

// BotUnlink — DELETE /api/bots/:kind/chats/:id (owner)
func BotUnlink(c *fiber.Ctx) error {
	id, err := strconv.ParseInt(c.Params("id"), 10, 64)
	if err != nil {
		return fail(c, services.ErrBadRequest)
	}
	return done(c, services.BotUnlink(c.Params("kind"), id))
}
