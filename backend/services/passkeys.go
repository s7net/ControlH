package services

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"crypto"
)

// Passkeys (WebAuthn) with the standard library only. Registration asks for no
// attestation, so the browser's own getPublicKey() is as trustworthy as the
// attestation object and no CBOR parser is needed.

var ErrPasskey = errors.New("this passkey was not accepted")

const challengeTTL = 5 * time.Minute

type challenge struct {
	userID  string // "" = sign-in
	expires time.Time
}

var (
	challengeMu sync.Mutex
	challenges  = map[string]challenge{}
)

var b64 = base64.RawURLEncoding

// NewChallenge makes a single-use challenge. userID is "" for a sign-in.
func NewChallenge(userID string) (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	challengeMu.Lock()
	defer challengeMu.Unlock()
	now := time.Now()
	for k, c := range challenges {
		if now.After(c.expires) {
			delete(challenges, k)
		}
	}
	if len(challenges) >= 1000 { // the sign-in route is public
		return "", errors.New("too many sign-in attempts, try again in a few minutes")
	}
	id := b64.EncodeToString(raw)
	challenges[id] = challenge{userID, now.Add(challengeTTL)}
	return id, nil
}

func takeChallenge(id, userID string) bool {
	challengeMu.Lock()
	defer challengeMu.Unlock()
	c, ok := challenges[id]
	delete(challenges, id)
	return ok && c.userID == userID && time.Now().Before(c.expires)
}

// PasskeyAnswer is what the browser returns, base64url encoded.
type PasskeyAnswer struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	ClientData string `json:"clientData"`
	AuthData   string `json:"authData"`
	Signature  string `json:"signature"`
	PublicKey  string `json:"publicKey"`
}

// check verifies everything but the signature. host is the site the browser
// signed for; the Host header is not used because reverse proxies change it.
func (a PasskeyAnswer) check(kind, userID string) (host string, clientData, authData []byte, err error) {
	clientData, err1 := b64.DecodeString(a.ClientData)
	authData, err2 := b64.DecodeString(a.AuthData)
	var client struct{ Type, Challenge, Origin string }
	if err1 != nil || err2 != nil || json.Unmarshal(clientData, &client) != nil || len(authData) < 37 {
		return "", nil, nil, ErrPasskey
	}
	origin, err := url.Parse(client.Origin)
	// The challenge is spent first, whatever else is wrong.
	if !takeChallenge(client.Challenge, userID) || client.Type != kind || err != nil || origin.Hostname() == "" {
		return "", nil, nil, ErrPasskey
	}
	host = origin.Hostname()
	rp := sha256.Sum256([]byte(host))
	const present, verified = 0x01, 0x04
	if !bytes.Equal(authData[:32], rp[:]) || authData[32]&present == 0 || authData[32]&verified == 0 {
		return "", nil, nil, ErrPasskey
	}
	return host, clientData, authData, nil
}

func parsePasskeyKey(der []byte) (crypto.PublicKey, error) {
	key, err := x509.ParsePKIXPublicKey(der)
	if err != nil {
		return nil, ErrPasskey
	}
	switch key.(type) {
	case *ecdsa.PublicKey, *rsa.PublicKey:
		return key, nil
	}
	return nil, ErrPasskey
}

// PasskeyAdd registers a passkey for a signed-in user.
func PasskeyAdd(userID string, a PasskeyAnswer) error {
	host, _, _, err := a.check("webauthn.create", userID)
	if err != nil {
		return err
	}
	der, err := b64.DecodeString(a.PublicKey)
	if err != nil || a.ID == "" {
		return ErrPasskey
	}
	if _, err := parsePasskeyKey(der); err != nil {
		return err
	}
	name := strings.TrimSpace(a.Name)
	if name == "" {
		name = "Passkey"
	}
	return changePeople(func(f *usersFile) error {
		if slices.ContainsFunc(f.Passkeys, func(p Passkey) bool { return p.ID == a.ID }) {
			return ErrPasskey
		}
		f.Passkeys = append(f.Passkeys, Passkey{ID: a.ID, UserID: userID, Name: name, PublicKey: der, RPID: host, Created: time.Now().UTC()})
		return nil
	})
}

// PasskeyLogin checks a sign-in and returns a session token.
func PasskeyLogin(a PasskeyAnswer) (string, error) {
	host, clientData, authData, err := a.check("webauthn.get", "")
	if err != nil {
		return "", err
	}
	usersMu.RLock()
	i := slices.IndexFunc(people.Passkeys, func(p Passkey) bool {
		return subtle.ConstantTimeCompare([]byte(p.ID), []byte(a.ID)) == 1 && p.RPID == host
	})
	var pk Passkey
	if i >= 0 {
		pk = people.Passkeys[i]
	}
	usersMu.RUnlock()
	if i < 0 {
		return "", ErrPasskey
	}
	key, err := parsePasskeyKey(pk.PublicKey)
	if err != nil {
		return "", err
	}
	sig, err := b64.DecodeString(a.Signature)
	if err != nil {
		return "", ErrPasskey
	}
	hash := sha256.Sum256(clientData)
	digest := sha256.Sum256(append(slices.Clone(authData), hash[:]...))
	ok := false
	switch k := key.(type) {
	case *ecdsa.PublicKey:
		ok = ecdsa.VerifyASN1(k, digest[:], sig)
	case *rsa.PublicKey:
		ok = rsa.VerifyPKCS1v15(k, crypto.SHA256, digest[:], sig) == nil
	}
	if !ok {
		return "", ErrPasskey
	}
	return newSession(pk.UserID)
}

type PasskeyInfo struct {
	ID      string    `json:"id"`
	Name    string    `json:"name"`
	Host    string    `json:"host"`
	Created time.Time `json:"created"`
}

func Passkeys(userID string) []PasskeyInfo {
	usersMu.RLock()
	defer usersMu.RUnlock()
	out := []PasskeyInfo{}
	for _, p := range people.Passkeys {
		if p.UserID == userID {
			out = append(out, PasskeyInfo{p.ID, p.Name, p.RPID, p.Created})
		}
	}
	return out
}

func PasskeyDelete(userID, id string) error {
	return changePeople(func(f *usersFile) error {
		f.Passkeys = slices.DeleteFunc(f.Passkeys, func(p Passkey) bool { return p.UserID == userID && p.ID == id })
		return nil
	})
}
