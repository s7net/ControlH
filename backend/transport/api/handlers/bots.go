package handlers

import (
	"strconv"

	"github.com/gofiber/fiber/v2"

	"hector/backend/services"
	"hector/backend/transport/api/middlewares"
)

// BotsList — GET /api/bots
func BotsList(c *fiber.Ctx) error {
	return c.JSON(fiber.Map{"bots": services.Bots(middlewares.Who(c))})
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

// BotCode — POST /api/bots/:kind/code: a link for the signed-in admin
func BotCode(c *fiber.Ctx) error {
	code, err := services.BotCode(middlewares.Who(c), c.Params("kind"))
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(fiber.Map{"code": code})
}

// BotClaim — PUT /api/bots/:kind/chat: link the signed-in admin by numeric ID
func BotClaim(c *fiber.Ctx) error {
	var req struct {
		ID int64 `json:"id"`
	}
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	name, err := services.BotClaim(c.Context(), middlewares.Who(c), c.Params("kind"), req.ID)
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(fiber.Map{"name": name})
}

// BotTest — POST /api/bots/:kind/test
func BotTest(c *fiber.Ctx) error {
	return done(c, services.BotTest(c.Context(), middlewares.Who(c), c.Params("kind")))
}

// BotUnlink — DELETE /api/bots/:kind/chats/:id
func BotUnlink(c *fiber.Ctx) error {
	id, err := strconv.ParseInt(c.Params("id"), 10, 64)
	if err != nil {
		return fail(c, services.ErrBadRequest)
	}
	return done(c, services.BotUnlink(middlewares.Who(c), c.Params("kind"), id))
}
