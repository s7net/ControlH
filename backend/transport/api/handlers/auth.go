package handlers

import (
	"errors"

	"github.com/gofiber/fiber/v2"

	"hector/backend/services"
	"hector/backend/transport/api/middlewares"
)

type loginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

// Login — POST /api/auth/login
func Login(c *fiber.Ctx) error {
	var req loginRequest
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	token, err := services.Login(req.Username, req.Password)
	if err != nil {
		if errors.Is(err, services.ErrInvalidCredentials) {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"message": "Wrong username or password",
				"code":    "invalid_credentials",
			})
		}
		return fail(c, err)
	}
	return c.JSON(fiber.Map{"token": token})
}

type setupRequest struct {
	Token    string `json:"token"`
	Username string `json:"username"`
	Password string `json:"password"`
}

// Setup — POST /api/setup, public: creates the admin with the one-time token
func Setup(c *fiber.Ctx) error {
	var req setupRequest
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	token, err := services.Setup(req.Token, req.Username, req.Password)
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(fiber.Map{"token": token})
}

// Me — GET /api/auth/me (reached only with a valid session)
func Me(c *fiber.Ctx) error {
	return c.JSON(middlewares.Who(c))
}

// ProfileSave — PUT /api/auth/me: the user's own username and password
func ProfileSave(c *fiber.Ctx) error {
	var req struct {
		Current  string `json:"current"`
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	token, err := services.ProfileSave(middlewares.Who(c), req.Current, req.Username, req.Password)
	if errors.Is(err, services.ErrInvalidCredentials) {
		// not code "session": the person stays signed in
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"message": "The current password is wrong", "code": "invalid_credentials"})
	}
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(fiber.Map{"token": token})
}

// Health — GET /api/health, public: what is wired up on this instance.
func Health(c *fiber.Ctx) error {
	return c.JSON(fiber.Map{
		"ok":                true,
		"loginConfigured":   services.LoginConfigured(),
		"hetznerConfigured": services.Ready(),
	})
}
