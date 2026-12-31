package handlers

import (
	"github.com/gofiber/fiber/v2"

	"hector/backend/services"
	"hector/backend/transport/api/middlewares"
)

// UsersList — GET /api/users (owner)
func UsersList(c *fiber.Ctx) error {
	return c.JSON(fiber.Map{"users": services.Users()})
}

// UserSave — POST /api/users, PUT /api/users/:id (owner)
func UserSave(c *fiber.Ctx) error {
	var req struct {
		Username string   `json:"username"`
		Password string   `json:"password"`
		ReadOnly bool     `json:"readOnly"`
		Projects []string `json:"projects"`
	}
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	return done(c, services.UserSave(c.Params("id"), req.Username, req.Password, req.ReadOnly, req.Projects))
}

// UserDelete — DELETE /api/users/:id (owner)
func UserDelete(c *fiber.Ctx) error {
	return done(c, services.UserDelete(c.Params("id")))
}

func sendChallenge(c *fiber.Ctx, userID string) error {
	ch, err := services.NewChallenge(userID)
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(fiber.Map{"challenge": ch})
}

// PasskeyLoginStart — POST /api/auth/passkey/start, public
func PasskeyLoginStart(c *fiber.Ctx) error { return sendChallenge(c, "") }

// PasskeyLogin — POST /api/auth/passkey, public
func PasskeyLogin(c *fiber.Ctx) error {
	var req services.PasskeyAnswer
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	token, err := services.PasskeyLogin(req)
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(fiber.Map{"token": token})
}

// PasskeysList — GET /api/passkeys: the signed-in user's own
func PasskeysList(c *fiber.Ctx) error {
	return c.JSON(fiber.Map{"passkeys": services.Passkeys(middlewares.Who(c).ID)})
}

// PasskeyStart — POST /api/passkeys/start
func PasskeyStart(c *fiber.Ctx) error { return sendChallenge(c, middlewares.Who(c).ID) }

// PasskeyAdd — POST /api/passkeys
func PasskeyAdd(c *fiber.Ctx) error {
	var req services.PasskeyAnswer
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	return done(c, services.PasskeyAdd(middlewares.Who(c).ID, req))
}

// PasskeyDelete — DELETE /api/passkeys/:id
func PasskeyDelete(c *fiber.Ctx) error {
	return done(c, services.PasskeyDelete(middlewares.Who(c).ID, c.Params("id")))
}
