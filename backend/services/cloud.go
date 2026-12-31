package services

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

// ErrBadRequest is a request the panel refuses before it reaches Hetzner.
var ErrBadRequest = errors.New("this request is not valid")

// Hetzner resources the panel passes through. true = api.hetzner.com.
var cloudResources = map[string]bool{
	"actions": false, "certificates": false, "datacenters": false, "firewalls": false,
	"floating_ips": false, "images": false, "isos": false, "load_balancer_types": false,
	"load_balancers": false, "locations": false, "networks": false, "placement_groups": false,
	"pricing": false, "primary_ips": false, "server_types": false, "servers": false,
	"ssh_keys": false, "volumes": false, "zones": false,
	"storage_boxes": true, "storage_box_types": true,
	"inference_models": true, "inference_token_types": true, "inference_tokens": true,
}

var cloudSegment = regexp.MustCompile(`^[A-Za-z0-9_.@*-]+$`)

// cloudPath checks a pass-through path and re-encodes it for Hetzner.
func cloudPath(raw string) (path string, unified bool, err error) {
	parts := strings.Split(strings.Trim(raw, "/"), "/")
	for i, p := range parts {
		p, err := url.PathUnescape(p)
		if err != nil || !cloudSegment.MatchString(p) || strings.Trim(p, ".") == "" {
			return "", false, ErrBadRequest
		}
		parts[i] = url.PathEscape(p)
	}
	unified, ok := cloudResources[parts[0]]
	if !ok {
		return "", false, ErrBadRequest
	}
	return "/" + strings.Join(parts, "/"), unified, nil
}

// CloudCall forwards one request to the project's Hetzner API and returns the
// answer unchanged. The signed-in user owns the token, so any operation on a
// known resource is allowed.
func CloudCall(ctx context.Context, accountID, method, rawPath, query string, body []byte) (json.RawMessage, error) {
	path, unified, err := cloudPath(rawPath)
	if err != nil || (len(body) > 0 && !json.Valid(body)) {
		return nil, ErrBadRequest
	}
	accID, c, err := clientFor(accountID)
	if err != nil {
		return nil, err
	}
	if query != "" {
		path += "?" + query
	}
	out, err := c.Raw(ctx, unified, method, path, body)
	if err == nil && method != http.MethodGet {
		invalidateAccountCaches(accID)
	}
	return out, err
}
