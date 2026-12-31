package hetzner

import (
	"context"
	"crypto/hmac"
	"crypto/md5"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Object Storage has no Hetzner API: buckets are managed over S3 with their
// own key pair, created in the Hetzner console.

// S3Locations are the locations that offer Object Storage.
var S3Locations = []string{"fsn1", "nbg1", "hel1"}

// S3 talks to Hetzner Object Storage through the project's proxy.
type S3 struct {
	access, secret string
	http           *http.Client
}

// S3 returns an Object Storage client that shares this client's route.
func (c *Client) S3(access, secret string) *S3 {
	return &S3{access: access, secret: secret, http: &http.Client{
		Transport:     c.http.Transport, // no Timeout: uploads take as long as they take
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

type Bucket struct {
	Name     string    `json:"name"`
	Location string    `json:"location"`
	Created  time.Time `json:"created"`
}

type Object struct {
	Key          string    `json:"key" xml:"Key"`
	Size         int64     `json:"size" xml:"Size"`
	LastModified time.Time `json:"lastModified" xml:"LastModified"`
	VersionID    string    `json:"-" xml:"VersionId"`
}

type ObjectPage struct {
	Objects []Object `json:"objects"`
	Folders []string `json:"folders"`
	Next    string   `json:"next"`
}

func hmacSHA256(key []byte, msg string) []byte {
	h := hmac.New(sha256.New, key)
	h.Write([]byte(msg))
	return h.Sum(nil)
}

// presign builds an AWS Signature V4 query-signed URL. Every request uses it,
// so there is one signer for API calls and for download links.
func presign(access, secret, method, region, host, key string, q url.Values, amz map[string]string, expires time.Duration, now time.Time) string {
	stamp := now.UTC().Format("20060102T150405Z")
	scope := stamp[:8] + "/" + region + "/s3/aws4_request"

	names := []string{"host"}
	headers := map[string]string{"host": host}
	for k, v := range amz {
		names = append(names, k)
		headers[k] = v
	}
	sort.Strings(names)
	canonical := ""
	for _, n := range names {
		canonical += n + ":" + headers[n] + "\n"
	}
	signed := strings.Join(names, ";")

	all := url.Values{}
	for k, v := range q {
		all[k] = v
	}
	all.Set("X-Amz-Algorithm", "AWS4-HMAC-SHA256")
	all.Set("X-Amz-Credential", access+"/"+scope)
	all.Set("X-Amz-Date", stamp)
	all.Set("X-Amz-Expires", strconv.Itoa(int(expires.Seconds())))
	all.Set("X-Amz-SignedHeaders", signed)
	query := strings.ReplaceAll(all.Encode(), "+", "%20")

	path := "/" + strings.NewReplacer("+", "%20", "%2F", "/").Replace(url.QueryEscape(key))
	request := strings.Join([]string{method, path, query, canonical, signed, "UNSIGNED-PAYLOAD"}, "\n")
	sum := sha256.Sum256([]byte(request))
	toSign := strings.Join([]string{"AWS4-HMAC-SHA256", stamp, scope, hex.EncodeToString(sum[:])}, "\n")

	k := hmacSHA256([]byte("AWS4"+secret), stamp[:8])
	k = hmacSHA256(k, region)
	k = hmacSHA256(k, "s3")
	k = hmacSHA256(k, "aws4_request")
	return "https://" + host + path + "?" + query + "&X-Amz-Signature=" + hex.EncodeToString(hmacSHA256(k, toSign))
}

func s3Host(loc, bucket string) string {
	host := loc + ".your-objectstorage.com"
	if bucket != "" {
		host = bucket + "." + host
	}
	return host
}

type s3Request struct {
	method, loc, bucket, key string
	query                    url.Values
	amz                      map[string]string // x-amz-* headers, signed
	header                   map[string]string
	body                     io.Reader
	size                     int64
}

func (s *S3) do(ctx context.Context, r s3Request) ([]byte, error) {
	target := presign(s.access, s.secret, r.method, r.loc, s3Host(r.loc, r.bucket), r.key, r.query, r.amz, 15*time.Minute, time.Now())
	body := r.body
	if r.size == 0 {
		body = http.NoBody
	}
	req, err := http.NewRequestWithContext(ctx, r.method, target, body)
	if err != nil {
		return nil, err
	}
	req.ContentLength = r.size
	for k, v := range r.amz {
		req.Header.Set(k, v)
	}
	for k, v := range r.header {
		req.Header.Set(k, v)
	}
	res, err := s.http.Do(req)
	if err != nil {
		if ue, ok := err.(*url.Error); ok {
			ue.URL = "https://" + s3Host(r.loc, r.bucket) // the signed URL is a credential
		}
		return nil, err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if err != nil {
		return nil, err
	}
	if res.StatusCode >= 300 {
		var e struct{ Code, Message string }
		_ = xml.Unmarshal(raw, &e)
		status := res.StatusCode
		if status < 400 {
			status = http.StatusBadGateway
		}
		if e.Message == "" {
			e.Message = "Object Storage in " + r.loc + " refused the request"
		}
		return nil, &APIError{Status: status, Code: e.Code, Message: e.Message}
	}
	return raw, nil
}

// Buckets lists the buckets of every location. failed names the locations that
// did not answer; the error is set only when none did.
func (s *S3) Buckets(ctx context.Context) (buckets []Bucket, failed []string, err error) {
	type answer struct {
		list []Bucket
		err  error
	}
	answers := make([]answer, len(S3Locations))
	var wg sync.WaitGroup
	for i, loc := range S3Locations {
		wg.Add(1)
		go func() {
			defer wg.Done()
			raw, err := s.do(ctx, s3Request{method: http.MethodGet, loc: loc})
			var res struct {
				Buckets []struct {
					Name         string    `xml:"Name"`
					CreationDate time.Time `xml:"CreationDate"`
				} `xml:"Buckets>Bucket"`
			}
			if err == nil {
				err = xml.Unmarshal(raw, &res)
			}
			answers[i].err = err
			for _, b := range res.Buckets {
				answers[i].list = append(answers[i].list, Bucket{Name: b.Name, Location: loc, Created: b.CreationDate})
			}
		}()
	}
	wg.Wait()

	buckets = []Bucket{}
	seen := map[string]int{}
	for i, a := range answers {
		if a.err != nil {
			failed = append(failed, S3Locations[i])
			err = a.err
			continue
		}
		for _, b := range a.list {
			at, dup := seen[b.Name]
			if !dup {
				seen[b.Name] = len(buckets)
				buckets = append(buckets, b)
				continue
			}
			// Hetzner does not document whether a location lists only its own
			// buckets. If two list the same one, the owner is the one that serves it.
			if _, e := s.do(ctx, s3Request{method: http.MethodHead, loc: buckets[at].Location, bucket: b.Name}); e != nil {
				buckets[at].Location = b.Location
			}
		}
	}
	if len(failed) < len(S3Locations) {
		err = nil
	}
	return buckets, failed, err
}

func (s *S3) BucketCreate(ctx context.Context, loc, bucket, acl string, lock bool) error {
	body := `<CreateBucketConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><LocationConstraint>` + loc + `</LocationConstraint></CreateBucketConfiguration>`
	amz := map[string]string{"x-amz-acl": acl}
	if lock {
		amz["x-amz-bucket-object-lock-enabled"] = "true"
	}
	_, err := s.do(ctx, s3Request{method: http.MethodPut, loc: loc, bucket: bucket, amz: amz, body: strings.NewReader(body), size: int64(len(body))})
	return err
}

func (s *S3) BucketDelete(ctx context.Context, loc, bucket string) error {
	_, err := s.do(ctx, s3Request{method: http.MethodDelete, loc: loc, bucket: bucket})
	return err
}

// BucketConfig reads one bucket setting ("policy", "cors", ...); "" when unset.
func (s *S3) BucketConfig(ctx context.Context, loc, bucket, name string) (string, error) {
	raw, err := s.do(ctx, s3Request{method: http.MethodGet, loc: loc, bucket: bucket, query: url.Values{name: {""}}})
	if e, ok := err.(*APIError); ok && e.Status == http.StatusNotFound && e.Code != "NoSuchBucket" {
		return "", nil
	}
	return string(raw), err
}

// BucketConfigSet writes one bucket setting; an empty value removes it.
func (s *S3) BucketConfigSet(ctx context.Context, loc, bucket, name, value string) error {
	r := s3Request{method: http.MethodPut, loc: loc, bucket: bucket, query: url.Values{name: {""}}}
	switch {
	case name == "acl": // a canned ACL: private or public-read
		r.amz = map[string]string{"x-amz-acl": value}
	case value == "":
		r.method = http.MethodDelete
	default:
		sum := md5.Sum([]byte(value)) // S3 requires Content-MD5 on these calls
		r.header = map[string]string{"Content-MD5": base64.StdEncoding.EncodeToString(sum[:])}
		r.body, r.size = strings.NewReader(value), int64(len(value))
	}
	_, err := s.do(ctx, r)
	return err
}

// Objects lists one page of a folder.
func (s *S3) Objects(ctx context.Context, loc, bucket, prefix, token string) (*ObjectPage, error) {
	q := url.Values{"list-type": {"2"}, "delimiter": {"/"}, "max-keys": {"200"}, "prefix": {prefix}}
	if token != "" {
		q.Set("continuation-token", token)
	}
	raw, err := s.do(ctx, s3Request{method: http.MethodGet, loc: loc, bucket: bucket, query: q})
	if err != nil {
		return nil, err
	}
	var res struct {
		Contents       []Object
		CommonPrefixes []struct{ Prefix string }
		Next           string `xml:"NextContinuationToken"`
	}
	if err := xml.Unmarshal(raw, &res); err != nil {
		return nil, fmt.Errorf("decode object list: %w", err)
	}
	page := &ObjectPage{Objects: []Object{}, Folders: []string{}, Next: res.Next}
	for _, o := range res.Contents {
		if o.Key != prefix { // the folder's own marker object
			page.Objects = append(page.Objects, o)
		}
	}
	for _, p := range res.CommonPrefixes {
		page.Folders = append(page.Folders, p.Prefix)
	}
	return page, nil
}

func (s *S3) ObjectPut(ctx context.Context, loc, bucket, key, contentType string, body io.Reader, size int64) error {
	_, err := s.do(ctx, s3Request{method: http.MethodPut, loc: loc, bucket: bucket, key: key, header: map[string]string{"Content-Type": contentType}, body: body, size: size})
	return err
}

func (s *S3) ObjectDelete(ctx context.Context, loc, bucket, key string) error {
	_, err := s.do(ctx, s3Request{method: http.MethodDelete, loc: loc, bucket: bucket, key: key})
	return err
}

// DeletePrefix deletes up to one listing page under prefix and reports whether
// more is left. With versions it also removes old versions and delete markers,
// which a bucket needs before it can be deleted.
func (s *S3) DeletePrefix(ctx context.Context, loc, bucket, prefix string, versions bool) (int, bool, error) {
	q := url.Values{"max-keys": {"500"}, "prefix": {prefix}}
	if versions {
		q.Set("versions", "")
	} else {
		q.Set("list-type", "2")
	}
	raw, err := s.do(ctx, s3Request{method: http.MethodGet, loc: loc, bucket: bucket, query: q})
	if err != nil {
		return 0, false, err
	}
	var res struct {
		IsTruncated  bool
		Contents     []Object
		Version      []Object
		DeleteMarker []Object
	}
	if err := xml.Unmarshal(raw, &res); err != nil {
		return 0, false, fmt.Errorf("decode object list: %w", err)
	}
	items := append(append(res.Contents, res.Version...), res.DeleteMarker...)

	var wg sync.WaitGroup
	var mu sync.Mutex
	var first error
	slots := make(chan struct{}, 8)
	for _, o := range items {
		wg.Add(1)
		slots <- struct{}{}
		go func() {
			defer func() { <-slots; wg.Done() }()
			r := s3Request{method: http.MethodDelete, loc: loc, bucket: bucket, key: o.Key}
			if o.VersionID != "" {
				r.query = url.Values{"versionId": {o.VersionID}}
			}
			if _, err := s.do(ctx, r); err != nil {
				mu.Lock()
				if first == nil {
					first = err
				}
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	return len(items), res.IsTruncated, first
}

// DownloadURL is a link that works without signing in until it expires.
func (s *S3) DownloadURL(loc, bucket, key string, expires time.Duration) string {
	return presign(s.access, s.secret, http.MethodGet, loc, s3Host(loc, bucket), key, nil, nil, expires, time.Now())
}
