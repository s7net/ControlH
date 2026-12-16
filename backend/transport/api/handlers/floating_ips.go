package handlers

import (
	"strconv"

	"github.com/gofiber/fiber/v2"

	"hector/backend/services"
	"hector/backend/types"
)

func floatingIPID(c *fiber.Ctx) (int64, error) {
	id, err := strconv.ParseInt(c.Params("id"), 10, 64)
	if err != nil {
		return 0, fiber.NewError(fiber.StatusBadRequest, "Invalid floating IP id")
	}
	return id, nil
}

// FloatingIPsList — GET /api/floating-ips?fresh=1
func FloatingIPsList(c *fiber.Ctx) error {
	fresh := c.Query("fresh") == "1"
	view, err := services.FloatingIPs(c.Context(), accountID(c), fresh)
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(view)
}

// FloatingIPCreate — POST /api/floating-ips
func FloatingIPCreate(c *fiber.Ctx) error {
	var req types.FloatingIPCreateRequest
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	res, err := services.FloatingIPCreate(c.Context(), accountID(c), req)
	if err != nil {
		return fail(c, err)
	}
	return c.Status(fiber.StatusCreated).JSON(res)
}

// FloatingIPUpdate — PUT /api/floating-ips/:id
func FloatingIPUpdate(c *fiber.Ctx) error {
	id, err := floatingIPID(c)
	if err != nil {
		return fail(c, err)
	}
	var req types.FloatingIPUpdateRequest
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	item, err := services.FloatingIPUpdate(c.Context(), accountID(c), id, req)
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(item)
}

// FloatingIPDelete — DELETE /api/floating-ips/:id
func FloatingIPDelete(c *fiber.Ctx) error {
	id, err := floatingIPID(c)
	if err != nil {
		return fail(c, err)
	}
	if err := services.FloatingIPDelete(c.Context(), accountID(c), id); err != nil {
		return fail(c, err)
	}
	return c.JSON(fiber.Map{"ok": true})
}

// FloatingIPAction — POST /api/floating-ips/:id/actions/:action
func FloatingIPAction(c *fiber.Ctx) error {
	id, err := floatingIPID(c)
	if err != nil {
		return fail(c, err)
	}
	payload := map[string]any{}
	if len(c.Body()) > 0 {
		if err := parseBody(c, &payload); err != nil {
			return fail(c, err)
		}
	}
	action, err := services.FloatingIPAction(c.Context(), accountID(c), id, c.Params("action"), payload)
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(fiber.Map{"action": action})
}
