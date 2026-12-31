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
	"time"

	"golang.org/x/crypto/acme"
	"golang.org/x/crypto/acme/autocert"
)

// HTTPS for the panel itself. While it is on, the panel does not answer on plain
// HTTP. The certificate comes from Let's Encrypt or is pasted in (a Cloudflare
// Origin certificate or any other). Everything is in data/tls. `ctrlh https`
// changes it, the panel reads it at start.

var ErrTLSInput = errors.New("HTTPS was not turned on")

const issueTimeout = 80 * time.Second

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

func tlsPath(name string) string { return dataPath(filepath.Join("tls", name)) }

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

// InitTLS opens the HTTPS port, or returns nil while HTTPS is off. With an error
// the panel must not start: falling back to plain HTTP would expose passwords.
func InitTLS() (net.Listener, error) {
	raw, err := os.ReadFile(tlsPath("tls.json"))
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var cfg TLSConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return nil, fmt.Errorf("read tls.json: %w", err)
	}
	cert, _ := os.ReadFile(tlsPath("cert.pem"))
	key, _ := os.ReadFile(tlsPath("key.pem"))
	s, err := newTLSServer(cfg, cert, key)
	if err != nil {
		return nil, err
	}
	if err := s.start(); err != nil {
		return nil, err
	}
	log.Printf("[tls] HTTPS is on, port %d, plain HTTP is closed", cfg.Port)
	return s.listener, nil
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
		s.config = &tls.Config{Certificates: []tls.Certificate{pair}, NextProtos: []string{"http/1.1"}}
	default:
		return nil, fmt.Errorf("%w: unknown choice %q", ErrTLSInput, cfg.Mode)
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
	return nil
}

func (s *tlsServer) stop() {
	s.listener.Close()
	s.helper.Close()
}

// issue requests a new domain's certificate from Let's Encrypt.
func (s *tlsServer) issue(ctx context.Context) error {
	if s.Mode != "letsencrypt" {
		return nil
	}
	done := make(chan error, 1)
	go func() {
		_, err := s.config.GetCertificate(&tls.ClientHelloInfo{
			ServerName:   s.Domain,
			CipherSuites: []uint16{tls.TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256},
		})
		done <- err
	}()
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
		return errors.New("no answer in time")
	}
}

// TLSSet tries the settings and saves them for the next start. The panel must
// be stopped, it may hold the same ports. If they do not work, the saved ones stay.
func TLSSet(cfg TLSConfig, cert, key string) error {
	cfg.Domain = strings.ToLower(strings.TrimSpace(cfg.Domain))
	s, err := newTLSServer(cfg, []byte(cert), []byte(key))
	if err != nil {
		return err
	}
	// checked only here: a panel whose certificate runs out later keeps answering
	if s.Mode != "letsencrypt" {
		if end := s.config.Certificates[0].Leaf.NotAfter; time.Now().After(end) {
			return fmt.Errorf("%w: this certificate expired on %s", ErrTLSInput, end.Format(time.DateOnly))
		}
	}
	if err := s.start(); err != nil {
		return err
	}
	defer s.stop()
	go func() { _ = http.Serve(s.listener, http.NotFoundHandler()) }() // for the certificate check
	ctx, cancel := context.WithTimeout(context.Background(), issueTimeout)
	defer cancel()
	if err := s.issue(ctx); err != nil {
		return fmt.Errorf("%w: Let's Encrypt gave no certificate for %s. Check that the domain points to this server and that ports 80 and 443 are open in every firewall. Details: %v", ErrTLSInput, cfg.Domain, err)
	}
	return saveTLS(cfg, cert, key)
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
