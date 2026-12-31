package services

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"hector/backend/config"
)

func TestSetupLinkWorksOnce(t *testing.T) {
	config.Cfg = &config.Config{AccountsFile: filepath.Join(t.TempDir(), "data", "accounts.json"), AdminUsername: "admin"}
	boot := func() {
		t.Helper()
		if err := InitAdmin(); err != nil {
			t.Fatal(err)
		}
	}

	boot()
	token := readSetupToken()
	if token == "" || LoginConfigured() {
		t.Fatal("first boot must create a setup token")
	}
	if boot(); readSetupToken() != token {
		t.Fatal("a restart must keep the link valid")
	}
	for _, bad := range []string{"", strings.Repeat("0", setupTokenLen)} {
		if _, err := Setup(bad, "amir", "long-enough"); !errors.Is(err, ErrSetupClosed) {
			t.Fatalf("token %q: got %v", bad, err)
		}
	}
	if _, err := Setup(token, "amir", "short"); !errors.Is(err, ErrSetupInvalid) {
		t.Fatalf("short password: got %v", err)
	}
	session, err := Setup(token, " amir ", "long-enough")
	if err != nil {
		t.Fatalf("setup failed: %v", err)
	}
	if _, err := CheckToken(session); err != nil {
		t.Fatalf("setup failed: %v", err)
	}
	if _, err := Setup(token, "eve", "long-enough"); !errors.Is(err, ErrSetupClosed) {
		t.Fatalf("second use: got %v", err)
	}

	boot() // from disk
	if raw, _ := os.ReadFile(dataPath("admin.json")); strings.Contains(string(raw), "long-enough") {
		t.Fatal("password stored in plain text")
	}
	if readSetupToken() != "" {
		t.Fatal("token must be gone after setup")
	}
	if _, err := Login("amir", "long-enough"); err != nil {
		t.Fatal(err)
	}
	for _, c := range [][2]string{{"amir", "wrong-pass"}, {"admin", "long-enough"}, {"amir", ""}} {
		if _, err := Login(c[0], c[1]); err == nil {
			t.Fatalf("login accepted %v", c)
		}
	}

	config.Cfg.AdminPassword = "from-env"
	if _, err := Login("admin", "from-env"); err != nil {
		t.Fatal("ADMIN_PASSWORD must win over the stored account")
	}
}
