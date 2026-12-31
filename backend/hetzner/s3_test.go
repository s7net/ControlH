package hetzner

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

// The example from the AWS Signature V4 documentation.
func TestPresignMatchesAWSExample(t *testing.T) {
	now := time.Date(2013, 5, 24, 0, 0, 0, 0, time.UTC)
	got := presign("AKIAIOSFODNN7EXAMPLE", "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "GET", "us-east-1",
		"examplebucket.s3.amazonaws.com", "test.txt", nil, nil, 24*time.Hour, now)
	if !strings.HasSuffix(got, "&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404") {
		t.Fatal(got)
	}
}

type fakeS3 func(*http.Request) (int, string)

func (f fakeS3) RoundTrip(r *http.Request) (*http.Response, error) {
	status, body := f(r)
	return &http.Response{StatusCode: status, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body)), Request: r}, nil
}

func TestS3(t *testing.T) {
	const list = `<ListAllMyBucketsResult><Buckets><Bucket><Name>media</Name><CreationDate>2026-01-02T03:04:05Z</CreationDate></Bucket></Buckets></ListAllMyBucketsResult>`
	var deleted []string
	s := &S3{access: "a", secret: "s", http: &http.Client{Transport: fakeS3(func(r *http.Request) (int, string) {
		switch {
		case r.URL.Host == "hel1.your-objectstorage.com":
			return 503, ""
		case r.Method == "GET" && r.URL.Host == "media.nbg1.your-objectstorage.com":
			return 200, `<R><IsTruncated>false</IsTruncated><Version><Key>a b/ü+.txt</Key><VersionId>v1</VersionId></Version></R>`
		case r.Method == "GET":
			return 200, list // both locations list the same bucket
		case r.Method == "HEAD" && strings.Contains(r.URL.Host, "fsn1"):
			return 404, ""
		case r.Method == "DELETE":
			deleted = append(deleted, r.URL.EscapedPath()+"@"+r.URL.Query().Get("versionId"))
		}
		return 204, ""
	})}}

	buckets, failed, err := s.Buckets(context.Background())
	if err != nil || len(failed) != 1 || failed[0] != "hel1" {
		t.Fatal(failed, err)
	}
	if len(buckets) != 1 || buckets[0].Location != "nbg1" {
		t.Fatalf("the bucket belongs to nbg1: %+v", buckets)
	}

	n, more, err := s.DeletePrefix(context.Background(), "nbg1", "media", "", true)
	if n != 1 || more || err != nil || len(deleted) != 1 || deleted[0] != "/a%20b/%C3%BC%2B.txt@v1" {
		t.Fatal(n, more, err, deleted)
	}
}
