package handlers

import (
	"github.com/gofiber/fiber/v2"

	"hector/backend/services"
	"hector/backend/types"
)

// AccountsList — GET /api/accounts
func AccountsList(c *fiber.Ctx) error {
	return c.JSON(fiber.Map{
		"accounts": services.Accounts(),
	})
}

// AccountAdd — POST /api/accounts
func AccountAdd(c *fiber.Ctx) error {
	var req types.AccountCreateRequest
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	acc, err := services.AccountAdd(c.Context(), req)
	if err != nil {
		return fail(c, err)
	}
	return c.Status(fiber.StatusCreated).JSON(acc)
}

// AccountUpdate — PUT /api/accounts/:id
func AccountUpdate(c *fiber.Ctx) error {
	var req types.AccountUpdateRequest
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	acc, err := services.AccountUpdate(c.Context(), c.Params("id"), req)
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(acc)
}

// AccountDelete — DELETE /api/accounts/:id
func AccountDelete(c *fiber.Ctx) error {
	if err := services.AccountDelete(c.Params("id")); err != nil {
		return fail(c, err)
	}
	return c.JSON(fiber.Map{"ok": true})
}

// AccountProbe — POST /api/accounts/:id/test
func AccountProbe(c *fiber.Ctx) error {
	res, err := services.AccountProbe(c.Context(), c.Params("id"))
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(res)
}
