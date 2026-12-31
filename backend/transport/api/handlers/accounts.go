package handlers

import (
	"slices"

	"github.com/gofiber/fiber/v2"

	"hector/backend/services"
	"hector/backend/transport/api/middlewares"
	"hector/backend/types"
)

// AccountsList — GET /api/accounts
func AccountsList(c *fiber.Ctx) error {
	who := middlewares.Who(c)
	list := slices.DeleteFunc(services.Accounts(), func(a types.AccountInfo) bool { return !who.CanSee(a.ID) })
	return c.JSON(fiber.Map{"accounts": list})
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

// AccountTry — POST /api/accounts/test
func AccountTry(c *fiber.Ctx) error {
	var req types.AccountTryRequest
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	res, err := services.AccountTry(c.Context(), req)
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(res)
}

// AccountProbe — POST /api/accounts/:id/test
func AccountProbe(c *fiber.Ctx) error {
	res, err := services.AccountProbe(c.Context(), c.Params("id"))
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(res)
}
