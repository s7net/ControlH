package handlers

import (
	"bytes"
	"io"
	"time"

	"github.com/gofiber/fiber/v2"

	"hector/backend/services"
)

// HetznerCall — ANY /api/hetzner/* : one Hetzner API request for the project.
func HetznerCall(c *fiber.Ctx) error {
	switch c.Method() {
	case fiber.MethodGet, fiber.MethodPost, fiber.MethodPut, fiber.MethodDelete:
	default:
		return c.SendStatus(fiber.StatusMethodNotAllowed)
	}
	query := string(c.Request().URI().QueryString())
	out, err := services.CloudCall(c.Context(), accountID(c), c.Method(), c.Params("*"), query, c.Body())
	if err != nil {
		return fail(c, err)
	}
	if len(out) == 0 {
		return c.JSON(fiber.Map{})
	}
	c.Set(fiber.HeaderContentType, fiber.MIMEApplicationJSON)
	return c.Send(out)
}

// StorageKeys — PUT /api/storage/keys {accessKey, secretKey}; empty = remove
func StorageKeys(c *fiber.Ctx) error {
	var req struct {
		AccessKey string `json:"accessKey"`
		SecretKey string `json:"secretKey"`
	}
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	acc, err := services.StorageKeysSet(c.Context(), accountID(c), req.AccessKey, req.SecretKey)
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(acc)
}

// BucketsList — GET /api/storage/buckets
func BucketsList(c *fiber.Ctx) error {
	buckets, failed, err := services.Buckets(c.Context(), accountID(c))
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(fiber.Map{"buckets": buckets, "failed": failed})
}

// BucketCreate — POST /api/storage/buckets
func BucketCreate(c *fiber.Ctx) error {
	var req struct {
		Location string `json:"location"`
		Name     string `json:"name"`
		Public   bool   `json:"public"`
		Lock     bool   `json:"lock"`
	}
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	return done(c, services.BucketCreate(c.Context(), accountID(c), req.Location, req.Name, req.Public, req.Lock))
}

// The routes below name the bucket with ?location=&bucket=.

// BucketDelete — DELETE /api/storage/buckets
func BucketDelete(c *fiber.Ctx) error {
	return done(c, services.BucketDelete(c.Context(), accountID(c), c.Query("location"), c.Query("bucket")))
}

// BucketConfigGet — GET /api/storage/config?name=policy
func BucketConfigGet(c *fiber.Ctx) error {
	value, err := services.BucketConfig(c.Context(), accountID(c), c.Query("location"), c.Query("bucket"), c.Query("name"))
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(fiber.Map{"value": value})
}

// BucketConfigSet — PUT /api/storage/config?name=policy {value}
func BucketConfigSet(c *fiber.Ctx) error {
	var req struct {
		Value string `json:"value"`
	}
	if err := parseBody(c, &req); err != nil {
		return fail(c, err)
	}
	return done(c, services.BucketConfigSet(c.Context(), accountID(c), c.Query("location"), c.Query("bucket"), c.Query("name"), req.Value))
}

// ObjectsList — GET /api/storage/objects?prefix=&token=
func ObjectsList(c *fiber.Ctx) error {
	page, err := services.Objects(c.Context(), accountID(c), c.Query("location"), c.Query("bucket"), c.Query("prefix"), c.Query("token"))
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(page)
}

// ObjectsDelete — DELETE /api/storage/objects?key= (a folder ends in "/"), or ?all=1
func ObjectsDelete(c *fiber.Ctx) error {
	n, more, err := services.ObjectsDelete(c.Context(), accountID(c), c.Query("location"), c.Query("bucket"), c.Query("key"), c.Query("all") == "1")
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(fiber.Map{"deleted": n, "more": more})
}

// ObjectLink — GET /api/storage/link?key=&minutes=
func ObjectLink(c *fiber.Ctx) error {
	link, err := services.ObjectLink(accountID(c), c.Query("location"), c.Query("bucket"), c.Query("key"), time.Duration(c.QueryInt("minutes", 60))*time.Minute)
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(fiber.Map{"url": link})
}

// UploadRoute is exempt from the request size limit.
const UploadRoute = "/storage/object"

// ObjectUpload — PUT /api/storage/object?key=&type= with the file as the body
func ObjectUpload(c *fiber.Ctx) error {
	size := c.Request().Header.ContentLength()
	if size < 0 {
		return c.SendStatus(fiber.StatusLengthRequired)
	}
	var body io.Reader = c.Context().RequestBodyStream()
	if c.Context().RequestBodyStream() == nil {
		body = bytes.NewReader(c.Body())
	}
	return done(c, services.ObjectUpload(c.Context(), accountID(c), c.Query("location"), c.Query("bucket"), c.Query("key"), c.Query("type", fiber.MIMEOctetStream), body, int64(size)))
}

func done(c *fiber.Ctx, err error) error {
	if err != nil {
		return fail(c, err)
	}
	return c.JSON(fiber.Map{"ok": true})
}
