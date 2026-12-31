package services

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"

	"hector/backend/config"
)

var (
	ErrSetupClosed  = errors.New("this setup link is invalid or was already used")
	ErrSetupInvalid = errors.New("a username and a password of at least 8 characters are required")
)

const (
	pbkdf2Rounds  = 600_000
	setupTokenLen = 64 // hex characters
)

// adminRecord is the admin account created through the one-time setup link.
type adminRecord struct {
	Username string `json:"username"`
	Salt     []byte `json:"salt"`
	Hash     []byte `json:"hash"`
	Epoch    int    `json:"epoch"` // like User.Epoch
}

var (
	// adminMu also serializes hashing, so login floods can't use every core.
	adminMu sync.Mutex
	admin   *adminRecord
	// readable without adminMu, which is held while a password is hashed
	ownerRecord atomic.Pointer[adminRecord]
)

// dataPath puts a file next to the accounts file.
func dataPath(name string) string {
	return filepath.Join(filepath.Dir(config.Cfg.AccountsFile), name)
}

func hashPassword(password string, salt []byte) ([]byte, error) {
	return pbkdf2.Key(sha256.New, password, salt, pbkdf2Rounds, 32)
}

func newPassword(password string) (salt, hash []byte, err error) {
	salt = make([]byte, 16)
	if _, err = rand.Read(salt); err != nil {
		return nil, nil, err
	}
	hash, err = hashPassword(password, salt)
	return salt, hash, err
}

// saveAdmin needs adminMu.
func saveAdmin(rec adminRecord) error {
	data, err := json.Marshal(rec)
	if err != nil {
		return err
	}
	path := dataPath("admin.json")
	if err := os.WriteFile(path+".tmp", data, 0o600); err != nil {
		return fmt.Errorf("write admin file: %w", err)
	}
	if err := os.Rename(path+".tmp", path); err != nil {
		return fmt.Errorf("replace admin file: %w", err)
	}
	admin = &rec
	ownerRecord.Store(admin)
	return nil
}

// InitAdmin loads the admin account. When there is none (and no
// ADMIN_PASSWORD), it makes sure a one-time setup token exists on disk.
func InitAdmin() error {
	if err := loadUsers(); err != nil {
		return err
	}
	adminMu.Lock()
	defer adminMu.Unlock()

	admin = nil
	ownerRecord.Store(nil)
	path := dataPath("admin.json")
	raw, err := os.ReadFile(path)
	switch {
	case err == nil:
		var rec adminRecord
		if err := json.Unmarshal(raw, &rec); err != nil {
			return fmt.Errorf("parse admin file %s: %w", path, err)
		}
		if rec.Username == "" || len(rec.Salt) == 0 || len(rec.Hash) == 0 {
			return fmt.Errorf("admin file %s is incomplete", path)
		}
		admin = &rec
		ownerRecord.Store(admin)
	case !os.IsNotExist(err):
		return fmt.Errorf("read admin file %s: %w", path, err)
	}

	tokenPath := dataPath("setup-token")
	if loginConfigured() {
		_ = os.Remove(tokenPath)
		return nil
	}
	if readSetupToken() != "" {
		return nil // keep a link that was already handed out valid across restarts
	}
	if err := os.MkdirAll(filepath.Dir(tokenPath), 0o700); err != nil {
		return fmt.Errorf("create data dir: %w", err)
	}
	token := make([]byte, setupTokenLen/2)
	if _, err := rand.Read(token); err != nil {
		return err
	}
	if err := os.WriteFile(tokenPath, []byte(hex.EncodeToString(token)), 0o600); err != nil {
		return fmt.Errorf("write setup token: %w", err)
	}
	return nil
}

func readSetupToken() string {
	raw, _ := os.ReadFile(dataPath("setup-token"))
	if token := strings.TrimSpace(string(raw)); len(token) == setupTokenLen {
		return token
	}
	return ""
}

// movedFromEnv is set once the .env login moved into admin.json.
var movedFromEnv atomic.Bool

// envPassword is ADMIN_PASSWORD, which wins over admin.json.
func envPassword() string {
	if movedFromEnv.Load() {
		return ""
	}
	return config.Cfg.AdminPassword
}

// ownerName is the username the owner signs in with.
func ownerName() string {
	if envPassword() != "" {
		return config.Cfg.AdminUsername
	}
	if rec := ownerRecord.Load(); rec != nil {
		return rec.Username
	}
	return ""
}

func loginConfigured() bool { return envPassword() != "" || admin != nil }

// LoginConfigured reports whether an admin account exists.
func LoginConfigured() bool {
	// not adminMu: it is held while a password is hashed
	return envPassword() != "" || ownerRecord.Load() != nil
}

// Setup creates the admin account with the one-time token and signs it in.
func Setup(token, username, password string) (string, error) {
	adminMu.Lock()
	defer adminMu.Unlock()

	want := readSetupToken()
	if loginConfigured() || want == "" || subtle.ConstantTimeCompare([]byte(token), []byte(want)) != 1 {
		return "", ErrSetupClosed
	}
	username = strings.TrimSpace(username)
	if username == "" || len(password) < 8 {
		return "", ErrSetupInvalid
	}

	salt, hash, err := newPassword(password)
	if err != nil {
		return "", err
	}
	if err := saveAdmin(adminRecord{Username: username, Salt: salt, Hash: hash}); err != nil {
		return "", err
	}
	_ = os.Remove(dataPath("setup-token")) // already useless: loginConfigured() is true now
	return newSession(OwnerID)
}

// checkCredentials verifies the admin. ADMIN_PASSWORD wins over the account
// from setup, which also makes it the way back in after a lost password.
func checkCredentials(username, password string) bool {
	if envPassword() != "" {
		userOK := subtle.ConstantTimeCompare([]byte(username), []byte(config.Cfg.AdminUsername)) == 1
		passOK := subtle.ConstantTimeCompare([]byte(password), []byte(envPassword())) == 1
		return userOK && passOK
	}
	adminMu.Lock()
	defer adminMu.Unlock()
	if admin == nil {
		return false
	}
	hash, err := hashPassword(password, admin.Salt)
	userOK := subtle.ConstantTimeCompare([]byte(username), []byte(admin.Username)) == 1
	return err == nil && subtle.ConstantTimeCompare(hash, admin.Hash) == 1 && userOK
}
