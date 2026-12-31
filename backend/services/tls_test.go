package services

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/pem"
	"io"
	"math/big"
	"net"
	"os"
	"strconv"
	"testing"
	"time"
)

func testCert(t *testing.T, until time.Time) (string, string) {
	t.Helper()
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	tpl := &x509.Certificate{SerialNumber: big.NewInt(1), NotAfter: until, DNSNames: []string{"panel.example.com"}}
	der, err := x509.CreateCertificate(rand.Reader, tpl, tpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := x509.MarshalPKCS8PrivateKey(key)
	return string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})), string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: raw}))
}

func freePort(t *testing.T) int {
	t.Helper()
	ln, err := net.Listen("tcp", ":0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port
}

func TestOwnCertificate(t *testing.T) {
	setupPeople(t)
	serve := func(ln net.Listener) error {
		for {
			c, err := ln.Accept()
			if err != nil {
				return err
			}
			go func() { _, _ = io.WriteString(c, "hi"); c.Close() }()
		}
	}
	InitTLS(serve)
	t.Cleanup(func() { _ = TLSSet(TLSConfig{}, "", "") })

	works := func(port int) bool {
		c, err := tls.Dial("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)), &tls.Config{InsecureSkipVerify: true})
		if err != nil {
			return false
		}
		defer c.Close()
		b, _ := io.ReadAll(c)
		return string(b) == "hi"
	}

	cert, key := testCert(t, time.Now().Add(time.Hour))
	_, otherKey := testCert(t, time.Now().Add(time.Hour))
	oldCert, oldKey := testCert(t, time.Now().Add(-time.Hour))
	port := freePort(t)
	cfg := TLSConfig{Mode: "cloudflare", Port: port}

	if TLSSet(cfg, cert, otherKey) == nil || TLSSet(cfg, oldCert, oldKey) == nil || TLSPort() != 0 {
		t.Fatal("a wrong or expired certificate must be refused")
	}
	if err := TLSSet(cfg, cert, key); err != nil || !works(port) {
		t.Fatal("HTTPS does not answer", err)
	}
	if st, err := os.Stat(tlsPath("key.pem")); err != nil || st.Mode().Perm() != 0o600 {
		t.Fatal("the private key must be readable by its owner only", err)
	}
	info := TLS()
	if !info.Running || info.Expires == nil || len(info.Names) != 1 {
		t.Fatalf("%+v", info)
	}

	// a change that fails keeps HTTPS running as it was
	taken, _ := net.Listen("tcp", ":0")
	defer taken.Close()
	if TLSSet(TLSConfig{Mode: "custom", Port: taken.Addr().(*net.TCPAddr).Port}, cert, key) == nil || !works(port) || TLSPort() != port {
		t.Fatal("a failed change broke HTTPS")
	}

	// and it comes back after a restart
	tlsActive.Swap(nil).stop()
	InitTLS(serve)
	if !works(port) {
		t.Fatal("HTTPS did not come back")
	}
	if err := TLSSet(TLSConfig{}, "", ""); err != nil || TLSPort() != 0 || works(port) {
		t.Fatal("HTTPS did not turn off", err)
	}
}

func TestDomainAndURL(t *testing.T) {
	for name, want := range map[string]bool{"panel.example.com": true, "example.com": true, "localhost": false, "1.2.3.4": false, "a..b.com": false, "*.example.com": false, "http://x.com": false} {
		if domainName.MatchString(name) != want {
			t.Errorf("%s", name)
		}
	}
	for _, c := range []struct {
		host string
		port int
		want string
	}{{"panel.example.com:8787", 443, "https://panel.example.com/a?b"}, {"panel.example.com", 8443, "https://panel.example.com:8443/a?b"}, {"[::1]:8787", 443, "https://[::1]/a?b"}} {
		if got := HTTPSURL(c.host, "/a?b", c.port); got != c.want {
			t.Errorf("%s: %s", c.host, got)
		}
	}
}
