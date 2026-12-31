// Package accounts manages multiple Hetzner Cloud API accounts persisted in a
// local JSON file (no external database). Each account gets its own cached
// hetzner.Client (with optional per-account proxy override).
package accounts

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"hector/backend/hetzner"
)

var (
	ErrNotFound     = errors.New("project not found")
	ErrInvalidInput = errors.New("project name and API token are required")
	ErrInvalidPaid  = errors.New("the paid date must look like 2026-12-31")
	ErrInvalidNote  = errors.New("the note can have 2000 characters, and the invoice day is 1 to 31")
)

// Account is one persisted Hetzner Cloud project token.
type Account struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Token string `json:"token"`
	Proxy string `json:"proxy,omitempty"`
	Note  string `json:"note,omitempty"`
	// InvoiceDay is the day of the month Hetzner bills this project, 0 = not set.
	InvoiceDay int `json:"invoiceDay,omitempty"`
	// InvoicePaid (2006-01-02): invoices up to this day are paid.
	InvoicePaid string    `json:"invoicePaid,omitempty"`
	S3Access    string    `json:"s3Access,omitempty"`
	S3Secret    string    `json:"s3Secret,omitempty"`
	CreatedAt   time.Time `json:"createdAt"`
}

// settled is the start for a new invoice day: we only ask about invoices from today on.
func settled() string { return time.Now().AddDate(0, 0, -1).Format(time.DateOnly) }

func (a Account) noteOK() bool {
	return utf8.RuneCountInString(a.Note) <= 2000 && a.InvoiceDay >= 0 && a.InvoiceDay <= 31
}

type filePayload struct {
	Accounts []Account `json:"accounts"`
}

// Store holds the accounts in memory, mirrors them to disk, and caches one
// hetzner.Client per account.
type Store struct {
	mu           sync.RWMutex
	path         string
	defaultProxy string
	baseURL      string
	accounts     []Account
	clients      map[string]*hetzner.Client
}

// New loads accounts from path (creating none if the file does not exist).
// When the store is empty and seedToken is non-empty (legacy HCLOUD_TOKEN in
// .env), it imports it once as "Default" so existing setups keep working.
func New(path, defaultProxy, baseURL, seedToken string) (*Store, error) {
	s := &Store{
		path:         path,
		defaultProxy: strings.TrimSpace(defaultProxy),
		baseURL:      strings.TrimSpace(baseURL),
		clients:      map[string]*hetzner.Client{},
	}

	raw, err := os.ReadFile(path)
	if err != nil && !os.IsNotExist(err) {
		return nil, fmt.Errorf("read accounts file %s: %w", path, err)
	}
	if len(raw) > 0 {
		var payload filePayload
		if err := json.Unmarshal(raw, &payload); err != nil {
			return nil, fmt.Errorf("parse accounts file %s: %w", path, err)
		}
		s.accounts = payload.Accounts
		for i, a := range s.accounts {
			if a.InvoiceDay > 0 && a.InvoicePaid == "" { // saved before invoices could be paid
				s.accounts[i].InvoicePaid = settled()
				_ = s.saveLocked()
			}
		}
	}

	if len(s.accounts) == 0 && strings.TrimSpace(seedToken) != "" {
		acc := Account{
			ID:        newID(),
			Name:      "Default",
			Token:     strings.TrimSpace(seedToken),
			CreatedAt: time.Now().UTC(),
		}
		s.accounts = append(s.accounts, acc)
		// Best-effort persist; if the directory is read-only we still run in memory.
		_ = s.saveLocked()
	}

	for _, acc := range s.accounts {
		c, err := s.buildClient(acc)
		if err != nil {
			// Skip broken proxy configs at boot rather than crashing; the UI can fix it.
			continue
		}
		s.clients[acc.ID] = c
	}

	return s, nil
}

func (s *Store) effectiveProxy(acc Account) string {
	if p := strings.TrimSpace(acc.Proxy); p != "" {
		return p
	}
	return s.defaultProxy
}

func (s *Store) buildClient(acc Account) (*hetzner.Client, error) {
	return hetzner.New(acc.Token, s.effectiveProxy(acc), s.baseURL)
}

// Count returns how many accounts are configured.
func (s *Store) Count() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.accounts)
}

// List returns copies of all configured accounts.
func (s *Store) List() []Account {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Account, len(s.accounts))
	copy(out, s.accounts)
	return out
}

// Get returns a single account by ID.
func (s *Store) Get(id string) (Account, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, a := range s.accounts {
		if a.ID == id {
			return a, true
		}
	}
	return Account{}, false
}

// Client resolves accountID (or defaults to the first configured account when
// empty) and returns (resolvedAccountID, client, error).
func (s *Store) Client(accountID string) (string, *hetzner.Client, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	if len(s.accounts) == 0 {
		return "", nil, hetzner.ErrNoToken
	}

	var target *Account
	if accountID == "" {
		target = &s.accounts[0]
	} else {
		for i := range s.accounts {
			if s.accounts[i].ID == accountID {
				target = &s.accounts[i]
				break
			}
		}
	}
	if target == nil {
		return "", nil, ErrNotFound
	}

	c, ok := s.clients[target.ID]
	if !ok || c == nil {
		var err error
		c, err = s.buildClient(*target)
		if err != nil {
			return "", nil, err
		}
	}
	return target.ID, c, nil
}

// Add validates the token against Hetzner API, persists the new account, and
// caches its client.
func (s *Store) Add(ctx context.Context, name, token, proxy, note string, invoiceDay int) (Account, error) {
	name = strings.TrimSpace(name)
	token = strings.TrimSpace(token)
	proxy = strings.TrimSpace(proxy)
	if name == "" || token == "" {
		return Account{}, ErrInvalidInput
	}

	acc := Account{
		ID:         newID(),
		Name:       name,
		Token:      token,
		Proxy:      proxy,
		Note:       strings.TrimSpace(note),
		InvoiceDay: invoiceDay,
		CreatedAt:  time.Now().UTC(),
	}
	if invoiceDay > 0 {
		acc.InvoicePaid = settled()
	}
	if !acc.noteOK() {
		return Account{}, ErrInvalidNote
	}

	client, err := s.buildClient(acc)
	if err != nil {
		return Account{}, err
	}
	if _, err := client.Locations(ctx); err != nil {
		return Account{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	s.accounts = append(s.accounts, acc)
	s.clients[acc.ID] = client
	if err := s.saveLocked(); err != nil {
		// Roll back in-memory state if disk write fails.
		s.accounts = s.accounts[:len(s.accounts)-1]
		delete(s.clients, acc.ID)
		return Account{}, err
	}
	return acc, nil
}

// Update edits an existing account's name, token (when non-empty), and/or
// proxy (when updateProxy is true); a nil note, invoiceDay or invoicePaid stays. If token or proxy changed, the new client
// is verified against Hetzner before saving.
func (s *Store) Update(ctx context.Context, id, name, token, proxy string, updateProxy bool, note *string, invoiceDay *int, invoicePaid *string) (Account, error) {
	name = strings.TrimSpace(name)
	token = strings.TrimSpace(token)
	proxy = strings.TrimSpace(proxy)

	s.mu.RLock()
	idx := -1
	var cur Account
	for i, a := range s.accounts {
		if a.ID == id {
			idx = i
			cur = a
			break
		}
	}
	s.mu.RUnlock()

	if idx == -1 {
		return Account{}, ErrNotFound
	}

	next := cur
	if name != "" {
		next.Name = name
	}
	if note != nil {
		next.Note = strings.TrimSpace(*note)
	}
	if invoiceDay != nil && *invoiceDay != cur.InvoiceDay {
		next.InvoiceDay, next.InvoicePaid = *invoiceDay, settled()
	}
	if invoicePaid != nil {
		if _, err := time.Parse(time.DateOnly, *invoicePaid); err != nil {
			return Account{}, ErrInvalidPaid
		}
		next.InvoicePaid = *invoicePaid
	}
	if !next.noteOK() {
		return Account{}, ErrInvalidNote
	}
	needsVerify := false
	if token != "" && token != cur.Token {
		next.Token = token
		needsVerify = true
	}
	proxy = keepPassword(proxy, cur.Proxy)
	if updateProxy && proxy != cur.Proxy {
		next.Proxy = proxy
		needsVerify = true
	}

	var nextClient *hetzner.Client
	if needsVerify {
		var err error
		nextClient, err = s.buildClient(next)
		if err != nil {
			return Account{}, err
		}
		if _, err := nextClient.Locations(ctx); err != nil {
			return Account{}, err
		}
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	// Re-locate index under write lock in case another mutation happened.
	idx = -1
	for i, a := range s.accounts {
		if a.ID == id {
			idx = i
			break
		}
	}
	if idx == -1 {
		return Account{}, ErrNotFound
	}
	prev := s.accounts[idx]
	s.accounts[idx] = next
	if err := s.saveLocked(); err != nil {
		s.accounts[idx] = prev
		return Account{}, err
	}
	if nextClient != nil {
		// next.ID, not id: id aliases a fiber request buffer that gets reused.
		s.clients[next.ID] = nextClient
	}
	return next, nil
}

// SetS3 stores the project's Object Storage keys; empty keys remove them.
func (s *Store) SetS3(id, access, secret string) (Account, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.accounts {
		if s.accounts[i].ID != id {
			continue
		}
		prev := s.accounts[i]
		s.accounts[i].S3Access, s.accounts[i].S3Secret = access, secret
		if err := s.saveLocked(); err != nil {
			s.accounts[i] = prev
			return Account{}, err
		}
		return s.accounts[i], nil
	}
	return Account{}, ErrNotFound
}

// Delete removes an account and its cached client.
func (s *Store) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	idx := -1
	for i, a := range s.accounts {
		if a.ID == id {
			idx = i
			break
		}
	}
	if idx == -1 {
		return ErrNotFound
	}

	prev := make([]Account, len(s.accounts))
	copy(prev, s.accounts)
	s.accounts = append(s.accounts[:idx], s.accounts[idx+1:]...)
	if err := s.saveLocked(); err != nil {
		s.accounts = prev
		return err
	}
	delete(s.clients, id)
	return nil
}

// keepPassword puts the saved password into a proxy URL that came back with the
// *** the browser was shown in its place (config.RedactProxy).
func keepPassword(next, saved string) string {
	n, err := hetzner.ParseProxy(next)
	if err != nil || n.User == nil {
		return next
	}
	if p, _ := n.User.Password(); p != "***" {
		return next
	}
	s, err := hetzner.ParseProxy(saved)
	if err != nil || s.User == nil {
		return next
	}
	pass, _ := s.User.Password()
	n.User = url.UserPassword(n.User.Username(), pass)
	return n.String()
}

// Try probes settings that are not saved. What is left out comes from the
// project id, which may be empty for a new one.
func (s *Store) Try(ctx context.Context, id, token, proxy string) (hetzner.ProbeReport, error) {
	acc, ok := s.Get(id)
	if id != "" && !ok {
		return hetzner.ProbeReport{}, ErrNotFound
	}
	if token = strings.TrimSpace(token); token != "" {
		acc.Token = token
	}
	acc.Proxy = keepPassword(strings.TrimSpace(proxy), acc.Proxy)
	client, err := s.buildClient(acc)
	if err != nil {
		return hetzner.ProbeReport{}, err
	}
	return client.Probe(ctx), nil
}

// Probe runs a connectivity & token check for one account.
func (s *Store) Probe(ctx context.Context, id string) (hetzner.ProbeReport, error) {
	_, client, err := s.Client(id)
	if err != nil {
		return hetzner.ProbeReport{}, err
	}
	return client.Probe(ctx), nil
}

func (s *Store) saveLocked() error {
	if s.path == "" {
		return nil
	}
	dir := filepath.Dir(s.path)
	if dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return fmt.Errorf("create accounts dir: %w", err)
		}
	}

	data, err := json.MarshalIndent(filePayload{Accounts: s.accounts}, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')

	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return fmt.Errorf("write accounts file: %w", err)
	}
	if err := os.Rename(tmp, s.path); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("replace accounts file: %w", err)
	}
	return nil
}

// TokenHint masks an API token for safe display in the UI.
func TokenHint(token string) string {
	token = strings.TrimSpace(token)
	if len(token) < 10 {
		return "••••••••"
	}
	return token[:4] + "••••" + token[len(token)-4:]
}

func newID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
