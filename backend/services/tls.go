package services

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/crypto/acme"
	"golang.org/x/crypto/acme/autocert"
)

// HTTPS for the panel itself, next to its plain HTTP port. The certificate
// comes from Let's Encrypt or is pasted in (a Cloudflare Origin certificate or
// any other). Everything is in data/tls.

var ErrTLSInput = errors.New("HTTPS was not turned on")

const issueTimeout = 80 * time.Second // Cloudflare gives up on a request after 100

var domainName = regexp.MustCompile(`^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$`)

// TLSConfig is the saved choice. Mode "" is off.
type TLSConfig struct {
	Mode   string `json:"mode"` // letsencrypt, cloudflare, custom
	Domain string `json:"domain"`
	Port   int    `json:"port"`
}

type tlsServer struct {
	TLSConfig
	config   *tls.Config
	listener net.Listener
	helper   *http.Server // port 80: certificate checks and redirects
}

var (
	tlsMu     sync.Mutex
	tlsActive atomic.Pointer[tlsServer]
	// tlsServe answers requests on a listener until it is closed.
	tlsServe func(net.Listener) error
)

func tlsPath(name string) string { return dataPath(filepath.Join("tls", name)) }

// TLSPort is the port HTTPS answers on, 0 while it is off.
func TLSPort() int {
	if s := tlsActive.Load(); s != nil {
		return s.Port
	}
	return 0
}

// HTTPSURL turns a request's Host into the panel's HTTPS address.
func HTTPSURL(host, uri string, port int) string {
	if name, _, err := net.SplitHostPort(host); err == nil {
		host = name
	}
	host = strings.Trim(host, "[]")
	if strings.Contains(host, ":") {
		host = "[" + host + "]"
	}
	if port != 443 {
		host += ":" + strconv.Itoa(port)
	}
	return "https://" + host + uri
}

// InitTLS starts HTTPS if it was turned on. A problem never stops the panel:
// plain HTTP stays up so the owner can fix it there.
func InitTLS(serve func(net.Listener) error) {
	tlsMu.Lock()
	defer tlsMu.Unlock()
	tlsServe = serve
	raw, err := os.ReadFile(tlsPath("tls.json"))
	if err != nil {
		if !os.IsNotExist(err) {
			log.Printf("[tls] HTTPS is off: %v", err)
		}
		return
	}
	var cfg TLSConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		log.Printf("[tls] HTTPS is off: %v", err)
		return
	}
	cert, _ := os.ReadFile(tlsPath("cert.pem"))
	key, _ := os.ReadFile(tlsPath("key.pem"))
	s, err := newTLSServer(cfg, cert, key)
	if err == nil {
		err = s.start()
	}
	if err != nil {
		log.Printf("[tls] HTTPS is off: %v", err)
		return
	}
	tlsActive.Store(s)
	log.Printf("[tls] HTTPS is on, port %d", cfg.Port)
}

func newTLSServer(cfg TLSConfig, cert, key []byte) (*tlsServer, error) {
	if cfg.Port < 1 || cfg.Port > 65535 {
		return nil, fmt.Errorf("%w: the port must be between 1 and 65535", ErrTLSInput)
	}
	s := &tlsServer{TLSConfig: cfg}
	redirect := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, HTTPSURL(r.Host, r.URL.RequestURI(), cfg.Port), http.StatusFound)
	})
	s.helper = &http.Server{Addr: ":80", Handler: redirect, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 30 * time.Second}

	switch cfg.Mode {
	case "letsencrypt":
		if !domainName.MatchString(cfg.Domain) {
			return nil, fmt.Errorf("%w: enter a domain name such as panel.example.com", ErrTLSInput)
		}
		m := &autocert.Manager{
			Prompt:     autocert.AcceptTOS,
			HostPolicy: autocert.HostWhitelist(cfg.Domain),
			Cache:      autocert.DirCache(tlsPath("letsencrypt")),
		}
		s.helper.Handler = m.HTTPHandler(redirect)
		s.config = &tls.Config{GetCertificate: m.GetCertificate, NextProtos: []string{"http/1.1", acme.ALPNProto}}
	case "cloudflare", "custom":
		pair, err := tls.X509KeyPair(cert, key)
		if err != nil {
			return nil, fmt.Errorf("%w: the certificate and private key do not fit together or are not in PEM format", ErrTLSInput)
		}
		if time.Now().After(pair.Leaf.NotAfter) {
			return nil, fmt.Errorf("%w: this certificate expired on %s", ErrTLSInput, pair.Leaf.NotAfter.Format(time.DateOnly))
		}
		s.config = &tls.Config{Certificates: []tls.Certificate{pair}, NextProtos: []string{"http/1.1"}}
	default:
		return nil, ErrBadRequest
	}
	s.config.MinVersion = tls.VersionTLS12
	return s, nil
}

func (s *tlsServer) start() error {
	// every address: a panel bound to 127.0.0.1 still needs HTTPS from outside
	ln, err := net.Listen("tcp", ":"+strconv.Itoa(s.Port))
	if err != nil {
		return fmt.Errorf("%w: port %d is not free. Another web server may be using it", ErrTLSInput, s.Port)
	}
	helper, err := net.Listen("tcp", s.helper.Addr)
	if err != nil && s.Mode == "letsencrypt" && s.Port != 443 {
		ln.Close()
		return fmt.Errorf("%w: Let's Encrypt checks the domain on port 80 or 443, and port 80 is not free", ErrTLSInput)
	}
	if err == nil {
		go func() { _ = s.helper.Serve(helper) }()
	}
	s.listener = tls.NewListener(ln, s.config)
	go func() { _ = tlsServe(s.listener) }()
	return nil
}

func (s *tlsServer) stop() {
	if s == nil {
		return
	}
	s.listener.Close()
	s.helper.Close()
}

// certificate gets the certificate a browser would see, which for a new
// Let's Encrypt domain means requesting it.
func (s *tlsServer) certificate(ctx context.Context) (*tls.Certificate, error) {
	if len(s.config.Certificates) > 0 {
		return &s.config.Certificates[0], nil
	}
	type answer struct {
		cert *tls.Certificate
		err  error
	}
	done := make(chan answer, 1)
	go func() {
		cert, err := s.config.GetCertificate(&tls.ClientHelloInfo{
			ServerName:   s.Domain,
			CipherSuites: []uint16{tls.TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256},
		})
		done <- answer{cert, err}
	}()
	select {
	case a := <-done:
		return a.cert, a.err
	case <-ctx.Done():
		return nil, errors.New("no answer in time")
	}
}

// TLSInfo is what the owner sees. The private key never leaves the server.
type TLSInfo struct {
	TLSConfig
	Running bool       `json:"running"`
	Expires *time.Time `json:"expires"`
	Names   []string   `json:"names"`
}

func TLS() TLSInfo {
	info := TLSInfo{Names: []string{}}
	s := tlsActive.Load()
	if s == nil {
		if raw, err := os.ReadFile(tlsPath("tls.json")); err == nil { // on, but it did not start
			_ = json.Unmarshal(raw, &info.TLSConfig)
		}
		return info
	}
	info.TLSConfig, info.Running = s.TLSConfig, true
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if cert, err := s.certificate(ctx); err == nil && cert.Leaf != nil {
		info.Expires, info.Names = &cert.Leaf.NotAfter, cert.Leaf.DNSNames
	}
	return info
}

// TLSSet turns HTTPS on, changes it, or turns it off (mode ""). If the new
// settings do not work, the previous ones stay.
func TLSSet(cfg TLSConfig, cert, key string) error {
	tlsMu.Lock()
	defer tlsMu.Unlock()
	old := tlsActive.Load()

	if cfg.Mode == "" {
		if err := os.Remove(tlsPath("tls.json")); err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("turn off HTTPS: %w", err)
		}
		tlsActive.Store(nil)
		old.stop()
		return nil
	}

	cfg.Domain = strings.ToLower(strings.TrimSpace(cfg.Domain))
	if cfg.Mode != "letsencrypt" {
		cfg.Domain = ""
	}
	next, err := newTLSServer(cfg, []byte(cert), []byte(key))
	if err != nil {
		return err
	}
	old.stop() // it may hold the same ports
	restore := func() {
		if old == nil {
			return
		}
		again := &tlsServer{TLSConfig: old.TLSConfig, config: old.config, helper: &http.Server{Addr: old.helper.Addr, Handler: old.helper.Handler, ReadHeaderTimeout: old.helper.ReadHeaderTimeout, IdleTimeout: old.helper.IdleTimeout}}
		if err := again.start(); err != nil {
			log.Printf("[tls] HTTPS is off: %v", err)
			tlsActive.Store(nil)
			return
		}
		tlsActive.Store(again)
	}
	if err := next.start(); err != nil {
		restore()
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), issueTimeout)
	defer cancel()
	if _, err := next.certificate(ctx); err != nil {
		next.stop()
		restore()
		log.Printf("[tls] Let's Encrypt, %s: %v", cfg.Domain, err)
		return fmt.Errorf("%w: Let's Encrypt gave no certificate for %s. Check that the domain points to this server and that ports 80 and 443 are open in every firewall. Details: %v", ErrTLSInput, cfg.Domain, err)
	}
	if err := saveTLS(cfg, cert, key); err != nil {
		next.stop()
		restore()
		return err
	}
	tlsActive.Store(next)
	return nil
}

func saveTLS(cfg TLSConfig, cert, key string) error {
	if err := os.MkdirAll(tlsPath(""), 0o700); err != nil {
		return fmt.Errorf("create tls folder: %w", err)
	}
	data, err := json.Marshal(cfg)
	if err != nil {
		return err
	}
	files := [][2]string{{"tls.json", string(data)}}
	if cfg.Mode != "letsencrypt" {
		files = [][2]string{{"cert.pem", cert}, {"key.pem", key}, {"tls.json", string(data)}}
	}
	for _, f := range files {
		path := tlsPath(f[0])
		if err := os.WriteFile(path+".tmp", []byte(f[1]), 0o600); err != nil {
			return fmt.Errorf("write %s: %w", f[0], err)
		}
		if err := os.Rename(path+".tmp", path); err != nil {
			return fmt.Errorf("replace %s: %w", f[0], err)
		}
	}
	return nil
}
