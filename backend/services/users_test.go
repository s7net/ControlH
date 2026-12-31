package services

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"fmt"
	"path/filepath"
	"testing"

	"hector/backend/config"
)

func setupPeople(t *testing.T) {
	t.Helper()
	old := config.Cfg
	t.Cleanup(func() { config.Cfg = old; people = usersFile{} })
	config.Cfg.AccountsFile = filepath.Join(t.TempDir(), "accounts.json")
	config.Cfg.AdminUsername, config.Cfg.AdminPassword = "boss", "boss-password"
	people = usersFile{}
}

func TestLimitedAdmin(t *testing.T) {
	setupPeople(t)
	if err := UserSave("", "sara", "long-enough", true, []string{"p1"}); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"sara", "boss", ""} {
		if UserSave("", name, "long-enough", false, nil) == nil {
			t.Fatalf("username %q must be refused", name)
		}
	}
	token, err := Login("sara", "long-enough")
	if err != nil {
		t.Fatal(err)
	}
	who, err := CheckToken(token)
	if err != nil || who.Owner || !who.ReadOnly || !who.CanSee("p1") || who.CanSee("p2") || who.CanSee("") {
		t.Fatalf("%+v %v", who, err)
	}
	if err := loadUsers(); err != nil { // from disk
		t.Fatal(err)
	}
	if err := UserSave(who.ID, "sara", "another-password", false, []string{"p2"}); err != nil {
		t.Fatal(err)
	}
	if _, err := CheckToken(token); err == nil {
		t.Fatal("a new password must end old sessions")
	}
	token, _ = Login("sara", "another-password")
	if err := UserDelete(who.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := CheckToken(token); err == nil {
		t.Fatal("a deleted admin must be signed out")
	}
}

func TestPasskey(t *testing.T) {
	setupPeople(t)
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	der, _ := x509.MarshalPKIXPublicKey(&key.PublicKey)
	const host = "panel.example.com"

	answer := func(kind, user, origin string, flags byte) PasskeyAnswer {
		ch, err := NewChallenge(user)
		if err != nil {
			t.Fatal(err)
		}
		client := []byte(fmt.Sprintf(`{"type":%q,"challenge":%q,"origin":%q}`, kind, ch, origin))
		rp := sha256.Sum256([]byte(host))
		auth := append(rp[:], flags, 0, 0, 0, 0)
		ch2 := sha256.Sum256(client)
		digest := sha256.Sum256(append(append([]byte{}, auth...), ch2[:]...))
		sig, _ := ecdsa.SignASN1(rand.Reader, key, digest[:])
		return PasskeyAnswer{ID: "cred", ClientData: b64.EncodeToString(client), AuthData: b64.EncodeToString(auth), Signature: b64.EncodeToString(sig), PublicKey: b64.EncodeToString(der)}
	}
	const good = "https://" + host

	if err := PasskeyAdd(OwnerID, answer("webauthn.create", "someone-else", good, 5)); err == nil {
		t.Fatal("a challenge belongs to one user")
	}
	if err := PasskeyAdd(OwnerID, answer("webauthn.create", OwnerID, good, 5)); err != nil {
		t.Fatal(err)
	}
	a := answer("webauthn.get", "", good, 5)
	token, err := PasskeyLogin(a)
	if err != nil {
		t.Fatal(err)
	}
	if who, err := CheckToken(token); err != nil || !who.Owner {
		t.Fatal(who, err)
	}
	if _, err := PasskeyLogin(a); err == nil {
		t.Fatal("an answer must not work twice")
	}
	forged := answer("webauthn.get", "", good, 5)
	other := answer("webauthn.get", "", good, 5)
	forged.Signature = other.Signature
	for name, bad := range map[string]PasskeyAnswer{
		"signature":      forged,
		"origin":         answer("webauthn.get", "", "https://evil.example.com", 5),
		"type":           answer("webauthn.create", "", good, 5),
		"not verified":   answer("webauthn.get", "", good, 1),
	} {
		if _, err := PasskeyLogin(bad); err == nil {
			t.Errorf("%s must be refused", name)
		}
	}
}
