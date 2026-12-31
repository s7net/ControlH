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

	// public; wrong passwords and passkeys count together, right ones do not
	attempts := middlewares.Attempts(10, true)
	api.Post("/auth/login", attempts, handlers.Login)
	api.Post("/setup", attempts, handlers.Setup)
	api.Get("/health", handlers.Health)
	api.Post("/auth/passkey/start", middlewares.Attempts(60, false), handlers.PasskeyLoginStart)
	api.Post("/auth/passkey", attempts, handlers.PasskeyLogin)

	// session required
	auth := api.Group("", middlewares.Auth)
	auth.Get("/auth/me", handlers.Me)
	auth.Put("/auth/me", attempts, handlers.ProfileSave)
	auth.Get("/passkeys", handlers.PasskeysList)
	auth.Post("/passkeys/start", handlers.PasskeyStart)
	auth.Post("/passkeys", handlers.PasskeyAdd)
	auth.Delete("/passkeys/:id", handlers.PasskeyDelete)

	// only the owner manages admins, projects and their keys
	auth.Get("/users", middlewares.Owner, handlers.UsersList)
	auth.Post("/users", middlewares.Owner, handlers.UserSave)
	auth.Put("/users/:id", middlewares.Owner, handlers.UserSave)
	auth.Delete("/users/:id", middlewares.Owner, handlers.UserDelete)

	auth.Get("/cache", middlewares.Owner, handlers.CacheGet)
	auth.Delete("/cache", middlewares.Owner, handlers.CacheClear)

	// the owner sets the bots up, everyone links their own chat
	auth.Get("/bots", handlers.BotsList)
	auth.Put("/bots/:kind", middlewares.Owner, handlers.BotSave)
	auth.Delete("/bots/:kind", middlewares.Owner, handlers.BotDelete)
	auth.Post("/bots/:kind/code", handlers.BotCode)
	auth.Put("/bots/:kind/chat", middlewares.Attempts(30, false), handlers.BotClaim)
	auth.Post("/bots/:kind/test", handlers.BotTest)
	auth.Delete("/bots/:kind/chats/:id", handlers.BotUnlink)

	auth.Get("/accounts", handlers.AccountsList)
	auth.Post("/accounts", middlewares.Owner, handlers.AccountAdd)
	auth.Put("/accounts/:id", middlewares.Owner, handlers.AccountUpdate)
	auth.Delete("/accounts/:id", middlewares.Owner, handlers.AccountDelete)
	auth.Post("/accounts/test", middlewares.Owner, handlers.AccountTry)
	auth.Post("/accounts/:id/test", middlewares.Owner, handlers.AccountProbe)

	// everything below works on one project
	project := auth.Group("", middlewares.Project)
	project.Get("/fleet", handlers.Fleet)

	project.Get("/catalog", handlers.Catalog)

	project.Post("/servers", handlers.ServerCreate)
	project.Get("/servers/:id", handlers.ServerGet)
	project.Put("/servers/:id", handlers.ServerRename)
	project.Delete("/servers/:id", handlers.ServerDelete)
	project.Get("/servers/:id/metrics", handlers.ServerMetrics)
	project.Get("/servers/:id/snapshots", handlers.ServerSnapshots)
	project.Post("/servers/:id/actions/:action", handlers.ServerAction)
	project.Post("/servers/:id/rescale", handlers.ServerRescale)
	project.Get("/servers/:id/job", handlers.ServerJob)

	project.Get("/floating-ips", handlers.FloatingIPsList)
	project.Post("/floating-ips", handlers.FloatingIPCreate)
	project.Put("/floating-ips/:id", handlers.FloatingIPUpdate)
	project.Delete("/floating-ips/:id", handlers.FloatingIPDelete)
	project.Post("/floating-ips/:id/actions/:action", handlers.FloatingIPAction)

	project.Get("/actions/:id", handlers.ActionGet)

	// every other Hetzner resource, passed through (services.CloudCall decides)
	project.All("/hetzner/*", handlers.HetznerCall)

	project.Put("/storage/keys", middlewares.Owner, handlers.StorageKeys)
	project.Get("/storage/buckets", handlers.BucketsList)
	project.Post("/storage/buckets", handlers.BucketCreate)
	project.Delete("/storage/buckets", handlers.BucketDelete)
	project.Get("/storage/config", handlers.BucketConfigGet)
	project.Put("/storage/config", handlers.BucketConfigSet)
	project.Get("/storage/objects", handlers.ObjectsList)
	project.Delete("/storage/objects", handlers.ObjectsDelete)
	project.Get("/storage/link", handlers.ObjectLink)
	project.Put(handlers.UploadRoute, handlers.ObjectUpload)
}
