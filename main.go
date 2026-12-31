package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"strconv"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/logger"

	"hector/backend/accounts"
	"hector/backend/config"
	"hector/backend/hetzner"
	"hector/backend/services"
	"hector/backend/transport/api/handlers"
	"hector/backend/transport/api/middlewares"
	apiRoutes "hector/backend/transport/api/routes"
	"hector/frontend"
)

func main() {
	if len(os.Args) > 1 {
		if err := command(os.Args[1:]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	log.Println("[app] ControlH starting")

	config.Load()

	store, err := accounts.New(config.Cfg.AccountsFile, config.Cfg.Proxy, config.Cfg.CloudAPIURL, config.Cfg.CloudToken)
	if err != nil {
		log.Fatalf("[cfg] %v", err)
	}
	services.Init(store)
	if err := services.InitAdmin(); err != nil {
		log.Fatalf("[setup] %v", err)
	}
	if err := services.LoadAllow(); err != nil {
		log.Fatalf("[allow] %v", err)
	}
	if err := services.InitBots(); err != nil {
		log.Fatalf("[bot] %v", err)
	}
	if !services.LoginConfigured() {
		// The token itself stays out of the log: the log file is world-readable.
		log.Printf("[setup] no admin account yet — run `ctrlh setup` on the server to get the setup link")
	}
	log.Printf("[hetzner] account store ready (accounts: %d, file: %s, default proxy: %v)", store.Count(), config.Cfg.AccountsFile, config.Cfg.Proxy != "")
	if list := store.List(); len(list) > 0 {
		if rep, err := store.Probe(context.Background(), list[0].ID); err == nil {
			logProbe(rep)
		}
	} else {
		log.Printf("[hetzner] no accounts configured yet — add a Hetzner API token in the web panel")
	}

	app := fiber.New(fiber.Config{
		DisableStartupMessage: true,
		StreamRequestBody:     true, // object uploads must not sit in memory
		// A handler that already wrote its response before returning an error
		// keeps it; everything unwritten gets the usual status treatment.
		ErrorHandler: func(c *fiber.Ctx, err error) error {
			if len(c.Response().Body()) > 0 {
				return nil
			}
			code := fiber.StatusInternalServerError
			var fe *fiber.Error
			if errors.As(err, &fe) {
				code = fe.Code
			}
			c.Set(fiber.HeaderContentType, fiber.MIMETextPlainCharsetUTF8)
			return c.Status(code).SendString(err.Error())
		},
	})
	app.Use(logger.New())
	app.Use(middlewares.AllowedOnly)
	app.Use(middlewares.BodyLimit("/api" + handlers.UploadRoute))

	apiRoutes.RegisterRoutes(app)
	log.Println("[api] routes registered")
	frontend.Register(app)
	log.Println("[web] frontend registered")

	secure, err := services.InitTLS()
	if err != nil {
		log.Fatalf("[tls] HTTPS cannot start: %v. Change it with `ctrlh ssl`, or turn it off: ctrlh ssl off", err)
	}
	if secure != nil {
		log.Fatal(app.Listener(secure))
	}

	address := config.Cfg.ApiHost + ":" + strconv.Itoa(config.Cfg.ApiPort)
	log.Printf("[api] listening on %s", address)
	log.Fatal(app.Listen(address))
}

// logProbe reports the boot-time connectivity check in the server log:
// proxy reachable?, Hetzner API reachable through it?, token accepted?
// It never stops the boot — the panel shows the same problems in the UI.
func logProbe(r hetzner.ProbeReport) {
	ms := func(d time.Duration) int64 { return d.Milliseconds() }
	route := "direct"
	if r.Proxy != "" {
		route = "via " + r.Proxy
		if !r.ProxyOK {
			log.Printf("[proxy] FAIL  %s unreachable after %d ms: %v", r.Proxy, ms(r.ProxyTime), r.ProxyErr)
			log.Printf("[proxy]       check PROXY_URL and that the proxy is running — every Hetzner call will fail (no direct fallback)")
			return
		}
		log.Printf("[proxy] OK    %s accepts connections (%d ms)", r.Proxy, ms(r.ProxyTime))
	} else {
		log.Printf("[proxy] none  PROXY_URL is empty — connecting to Hetzner directly")
	}

	switch {
	case r.APIErr != nil:
		log.Printf("[proxy] FAIL  %s %s: no answer after %d ms: %v", r.APIHost, route, ms(r.APITime), r.APIErr)
		if r.Proxy != "" {
			log.Printf("[proxy]       the proxy is up but did not get through to %s (wrong protocol/port, bad credentials, or blocked)", r.APIHost)
		}
	case r.APIStatus == 407:
		log.Printf("[proxy] FAIL  %s rejected the username/password (HTTP 407) — check the credentials in PROXY_URL", r.Proxy)
	case r.APIStatus == 401:
		log.Printf("[proxy] OK    %s %s answers (HTTP 401, %d ms) — but HCLOUD_TOKEN is missing or rejected", r.APIHost, route, ms(r.APITime))
	case r.APIStatus >= 400:
		log.Printf("[proxy] WARN  %s %s answered HTTP %d (%d ms)", r.APIHost, route, r.APIStatus, ms(r.APITime))
	default:
		log.Printf("[proxy] OK    %s %s answers (HTTP %d, %d ms), token accepted", r.APIHost, route, r.APIStatus, ms(r.APITime))
	}

	if r.Proxy != "" {
		if r.ExitIP != "" {
			log.Printf("[proxy] OK    exit IP through the proxy: %s", r.ExitIP)
		} else if r.ExitErr != nil {
			log.Printf("[proxy] WARN  exit IP check failed: %v", r.ExitErr)
		}
	}
}
