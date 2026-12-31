package services

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"hector/backend/config"
)

func setupPeople(t *testing.T) {
	t.Helper()
	old := config.Cfg
	t.Cleanup(func() { config.Cfg = old; people = usersFile{} })
	config.Cfg = &config.Config{AccountsFile: filepath.Join(t.TempDir(), "accounts.json"), AdminUsername: "boss", AdminPassword: "boss-password"}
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

func TestProfile(t *testing.T) {
	setupPeople(t)
	who := func(token string) Identity {
		t.Helper()
		w, err := CheckToken(token)
		if err != nil {
			t.Fatal(err)
		}
		return w
	}
	config.Cfg.AdminPassword = ""
	t.Cleanup(func() { admin = nil; ownerRecord.Store(nil) })
	salt, hash, _ := newPassword("first-pass")
	if err := saveAdmin(adminRecord{Username: "amir", Salt: salt, Hash: hash}); err != nil {
		t.Fatal(err)
	}
	if err := UserSave("", "sara", "long-enough", true, []string{"p1"}); err != nil {
		t.Fatal(err)
	}

	for _, c := range []struct{ name, pass, next, taken string }{{"amir", "first-pass", "owner", "sara"}, {"sara", "long-enough", "sahar", "owner"}} {
		old, err := Login(c.name, c.pass)
		if err != nil {
			t.Fatal(err)
		}
		me := who(old)
		for _, bad := range [][3]string{{"wrong", c.next, "second-pass"}, {c.pass, c.taken, ""}, {c.pass, " ", ""}, {c.pass, c.next, "short"}} {
			if _, err := ProfileSave(me, bad[0], bad[1], bad[2]); err == nil {
				t.Fatalf("%s: accepted %v", c.name, bad)
			}
		}
		if _, err := ProfileSave(me, c.pass, c.next, ""); err != nil || who(old).Username != c.next {
			t.Fatal("a new username alone keeps every session", err)
		}
		fresh, err := ProfileSave(who(old), c.pass, c.next, "second-pass")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := CheckToken(old); err == nil {
			t.Fatal("a new password must end other sessions")
		}
		if now := who(fresh); now.Owner != me.Owner || now.ReadOnly != me.ReadOnly || len(now.Projects) != len(me.Projects) {
			t.Fatalf("access changed: %+v", now)
		}
		if _, err := Login(c.next, "second-pass"); err != nil {
			t.Fatal(err)
		}
		if _, err := Login(c.name, c.pass); err == nil {
			t.Fatal("the old login still works")
		}
	}
}

func TestMoveLoginFromEnv(t *testing.T) {
	setupPeople(t)
	t.Chdir(t.TempDir())
	t.Cleanup(func() { admin = nil; ownerRecord.Store(nil); movedFromEnv.Store(false) })
	old, _ := Login("boss", "boss-password")
	me, err := CheckToken(old)
	if err != nil || !me.FromEnv {
		t.Fatal(me, err)
	}
	if _, err := ProfileSave(me, "boss-password", "boss", ""); err == nil || envPassword() == "" {
		t.Fatal("a password that is not in .env would come back after a restart")
	}
	if err := os.WriteFile(".env", []byte("# mine\nADMIN_USERNAME=boss\nADMIN_PASSWORD='boss-password'\nAPI_PORT=9000\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := ProfileSave(me, "wrong", "boss", ""); err == nil {
		t.Fatal("wrong password accepted")
	}
	fresh, err := ProfileSave(me, "boss-password", "amir", "")
	if err != nil {
		t.Fatal(err)
	}
	if left, _ := os.ReadFile(".env"); string(left) != "# mine\nAPI_PORT=9000\n" {
		t.Fatalf("%q", left)
	}
	if now, err := CheckToken(fresh); err != nil || now.FromEnv || now.Username != "amir" {
		t.Fatal(now, err)
	}
	if _, err := CheckToken(old); err == nil {
		t.Fatal("old sessions must end")
	}
	// as after a restart, without the .env login
	config.Cfg.AdminPassword = ""
	movedFromEnv.Store(false)
	if err := InitAdmin(); err != nil {
		t.Fatal(err)
	}
	if _, err := Login("amir", "boss-password"); err != nil {
		t.Fatal(err)
	}
}
