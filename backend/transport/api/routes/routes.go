// Package routes registers every HTTP route of the panel. The file is the
// authoritative list of the API surface.
package routes

import (
	"github.com/gofiber/fiber/v2"

	"hector/backend/transport/api/handlers"
	"hector/backend/transport/api/middlewares"
)

func RegisterRoutes(app *fiber.App) {
	// for uptime monitors and a quick look in the browser
	app.Get("/up", func(c *fiber.Ctx) error { return c.SendString("Online") })

	api := app.Group("/api")

	// public
	api.Post("/auth/login", handlers.Login)
	api.Post("/setup", handlers.Setup)
	api.Get("/health", handlers.Health)

	// session required
	auth := api.Group("", middlewares.Auth)
	auth.Get("/auth/me", handlers.Me)

	auth.Get("/accounts", handlers.AccountsList)
	auth.Post("/accounts", handlers.AccountAdd)
	auth.Put("/accounts/:id", handlers.AccountUpdate)
	auth.Delete("/accounts/:id", handlers.AccountDelete)
	auth.Post("/accounts/:id/test", handlers.AccountProbe)

	auth.Get("/fleet", handlers.Fleet)

	auth.Get("/catalog", handlers.Catalog)

	auth.Post("/servers", handlers.ServerCreate)
	auth.Get("/servers/:id", handlers.ServerGet)
	auth.Put("/servers/:id", handlers.ServerRename)
	auth.Delete("/servers/:id", handlers.ServerDelete)
	auth.Get("/servers/:id/metrics", handlers.ServerMetrics)
	auth.Get("/servers/:id/snapshots", handlers.ServerSnapshots)
	auth.Post("/servers/:id/actions/:action", handlers.ServerAction)
	auth.Post("/servers/:id/rescale", handlers.ServerRescale)
	auth.Get("/servers/:id/job", handlers.ServerJob)

	auth.Get("/floating-ips", handlers.FloatingIPsList)
	auth.Post("/floating-ips", handlers.FloatingIPCreate)
	auth.Put("/floating-ips/:id", handlers.FloatingIPUpdate)
	auth.Delete("/floating-ips/:id", handlers.FloatingIPDelete)
	auth.Post("/floating-ips/:id/actions/:action", handlers.FloatingIPAction)

	auth.Get("/actions/:id", handlers.ActionGet)

	// every other Hetzner resource, passed through (services.CloudCall decides)
	auth.All("/hetzner/*", handlers.HetznerCall)

	auth.Put("/storage/keys", handlers.StorageKeys)
	auth.Get("/storage/buckets", handlers.BucketsList)
	auth.Post("/storage/buckets", handlers.BucketCreate)
	auth.Delete("/storage/buckets", handlers.BucketDelete)
	auth.Get("/storage/config", handlers.BucketConfigGet)
	auth.Put("/storage/config", handlers.BucketConfigSet)
	auth.Get("/storage/objects", handlers.ObjectsList)
	auth.Delete("/storage/objects", handlers.ObjectsDelete)
	auth.Get("/storage/link", handlers.ObjectLink)
	auth.Put(handlers.UploadRoute, handlers.ObjectUpload)
}
