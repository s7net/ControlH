package services

import (
	"context"
	"errors"
	"fmt"
	"io"
	"regexp"
	"slices"
	"strings"
	"time"

	"hector/backend/accounts"
	"hector/backend/hetzner"
	"hector/backend/types"
)

// ErrS3KeysMissing means the project has no Object Storage keys yet.
var ErrS3KeysMissing = errors.New("add this project's S3 keys first")

const s3Timeout = 60 * time.Second

var bucketName = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$`)

// bucket settings the panel edits as text
var bucketConfigs = []string{"acl", "versioning", "policy", "cors", "lifecycle", "object-lock"}

func s3Hint(a accounts.Account) string {
	if a.S3Access == "" {
		return ""
	}
	return accounts.TokenHint(a.S3Access)
}

func s3For(accountID string) (*hetzner.S3, error) {
	accID, c, err := clientFor(accountID)
	if err != nil {
		return nil, err
	}
	acc, ok := accountStore.Get(accID)
	if !ok {
		return nil, accounts.ErrNotFound
	}
	if acc.S3Access == "" {
		return nil, ErrS3KeysMissing
	}
	return c.S3(acc.S3Access, acc.S3Secret), nil
}

// checkBucket guards the host name built from these two values.
func checkBucket(loc, bucket string) error {
	if !slices.Contains(hetzner.S3Locations, loc) {
		return fmt.Errorf("%w: unknown location", ErrBadRequest)
	}
	if !bucketName.MatchString(bucket) {
		return fmt.Errorf("%w: a bucket name has 3 to 63 lowercase letters, digits and dashes", ErrBadRequest)
	}
	return nil
}

// bucketClient is the start of every call on one bucket.
func bucketClient(accountID, loc, bucket string) (*hetzner.S3, error) {
	if err := checkBucket(loc, bucket); err != nil {
		return nil, err
	}
	return s3For(accountID)
}

// StorageKeysSet checks a key pair against Hetzner, then stores it. Empty keys
// disconnect Object Storage.
func StorageKeysSet(ctx context.Context, accountID, access, secret string) (types.AccountInfo, error) {
	access, secret = strings.TrimSpace(access), strings.TrimSpace(secret)
	accID, c, err := clientFor(accountID)
	if err != nil {
		return types.AccountInfo{}, err
	}
	if (access == "") != (secret == "") {
		return types.AccountInfo{}, fmt.Errorf("%w: both the access key and the secret key are needed", ErrBadRequest)
	}
	if access != "" {
		ctx, cancel := context.WithTimeout(ctx, s3Timeout)
		defer cancel()
		if _, _, err := c.S3(access, secret).Buckets(ctx); err != nil {
			return types.AccountInfo{}, err
		}
	}
	acc, err := accountStore.SetS3(accID, access, secret)
	if err != nil {
		return types.AccountInfo{}, err
	}
	return toAccountInfo(acc), nil
}

func Buckets(ctx context.Context, accountID string) ([]hetzner.Bucket, []string, error) {
	s, err := s3For(accountID)
	if err != nil {
		return nil, nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, s3Timeout)
	defer cancel()
	return s.Buckets(ctx)
}

func BucketCreate(ctx context.Context, accountID, loc, bucket string, public, lock bool) error {
	s, err := bucketClient(accountID, loc, bucket)
	if err != nil {
		return err
	}
	acl := "private"
	if public {
		acl = "public-read"
	}
	ctx, cancel := context.WithTimeout(ctx, s3Timeout)
	defer cancel()
	return s.BucketCreate(ctx, loc, bucket, acl, lock)
}

func BucketDelete(ctx context.Context, accountID, loc, bucket string) error {
	s, err := bucketClient(accountID, loc, bucket)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, s3Timeout)
	defer cancel()
	return s.BucketDelete(ctx, loc, bucket)
}

func BucketConfig(ctx context.Context, accountID, loc, bucket, name string) (string, error) {
	s, err := bucketClient(accountID, loc, bucket)
	if err != nil {
		return "", err
	}
	if !slices.Contains(bucketConfigs, name) {
		return "", ErrBadRequest
	}
	ctx, cancel := context.WithTimeout(ctx, s3Timeout)
	defer cancel()
	return s.BucketConfig(ctx, loc, bucket, name)
}

func BucketConfigSet(ctx context.Context, accountID, loc, bucket, name, value string) error {
	s, err := bucketClient(accountID, loc, bucket)
	if err != nil {
		return err
	}
	if !slices.Contains(bucketConfigs, name) || (name == "acl" && value != "private" && value != "public-read") {
		return ErrBadRequest
	}
	ctx, cancel := context.WithTimeout(ctx, s3Timeout)
	defer cancel()
	return s.BucketConfigSet(ctx, loc, bucket, name, strings.TrimSpace(value))
}

func Objects(ctx context.Context, accountID, loc, bucket, prefix, token string) (*hetzner.ObjectPage, error) {
	s, err := bucketClient(accountID, loc, bucket)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, s3Timeout)
	defer cancel()
	return s.Objects(ctx, loc, bucket, prefix, token)
}

// ObjectsDelete deletes one object, one page of a folder (prefix ends in "/")
// or one page of the whole bucket (all). more = call again.
func ObjectsDelete(ctx context.Context, accountID, loc, bucket, key string, all bool) (deleted int, more bool, err error) {
	s, err := bucketClient(accountID, loc, bucket)
	if err != nil {
		return 0, false, err
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	switch {
	case all && key == "":
		return s.DeletePrefix(ctx, loc, bucket, "", true)
	case key == "" || all:
		return 0, false, ErrBadRequest
	case strings.HasSuffix(key, "/"):
		return s.DeletePrefix(ctx, loc, bucket, key, false)
	}
	return 1, false, s.ObjectDelete(ctx, loc, bucket, key)
}

func ObjectLink(accountID, loc, bucket, key string, expires time.Duration) (string, error) {
	s, err := bucketClient(accountID, loc, bucket)
	if err != nil {
		return "", err
	}
	if key == "" || expires < time.Minute || expires > 7*24*time.Hour {
		return "", fmt.Errorf("%w: a link lasts from 1 minute to 7 days", ErrBadRequest)
	}
	return s.DownloadURL(loc, bucket, key, expires), nil
}

// ObjectUpload streams one file to the bucket.
// shortcut: a single S3 PUT, 5 GB at most; use multipart upload for bigger files.
func ObjectUpload(ctx context.Context, accountID, loc, bucket, key, contentType string, body io.Reader, size int64) error {
	s, err := bucketClient(accountID, loc, bucket)
	if err != nil {
		return err
	}
	if key == "" || len(key) > 1024 {
		return fmt.Errorf("%w: a file name has 1 to 1024 bytes", ErrBadRequest)
	}
	return s.ObjectPut(ctx, loc, bucket, key, contentType, body, size)
}
