package middlewares

import "github.com/gofiber/fiber/v2"

// BodyLimit restores the size limit that StreamRequestBody turns off, for
// every path but the upload one. Chunked bodies have no length to check.
func BodyLimit(except string) fiber.Handler {
	return func(c *fiber.Ctx) error {
		n := c.Request().Header.ContentLength()
		if c.Path() != except && (n == -1 || n > fiber.DefaultBodyLimit) {
			c.Context().SetConnectionClose()
			return c.Status(fiber.StatusRequestEntityTooLarge).JSON(fiber.Map{"message": "Request is too large", "code": "too_large"})
		}
		return c.Next()
	}
}
