package services

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"hector/backend/config"
)

// The owner is the account from setup or .env. Everyone else is an admin with
// limited access, stored in data/users.json together with all passkeys.

// OwnerID is the owner's session subject. Tokens from older versions use it too.
const OwnerID = "admin"

var (
	ErrForbidden = errors.New("your account does not have access to this")
	ErrUserInput = errors.New("a username that is not taken and a password of at least 8 characters are required")
)

type User struct {
	ID       string   `json:"id"`
	Username string   `json:"username"`
	Salt     []byte   `json:"salt"`
	Hash     []byte   `json:"hash"`
	ReadOnly bool     `json:"readOnly"`
	Projects []string `json:"projects"` // account IDs
	// Epoch goes into sessions; a new password raises it and ends old ones.
	Epoch int `json:"epoch"`
}

type Passkey struct {
	ID        string    `json:"id"` // credential ID, base64url
	UserID    string    `json:"userId"`
	Name      string    `json:"name"`
	PublicKey []byte    `json:"publicKey"` // SPKI, DER
	RPID      string    `json:"rpId"`
	Created   time.Time `json:"created"`
}

type usersFile struct {
	Users    []User    `json:"users"`
	Passkeys []Passkey `json:"passkeys"`
}

var (
	usersMu sync.RWMutex
	people  usersFile
)

func loadUsers() error {
	usersMu.Lock()
	defer usersMu.Unlock()
	people = usersFile{}
	raw, err := os.ReadFile(dataPath("users.json"))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("read users file: %w", err)
	}
	if err := json.Unmarshal(raw, &people); err != nil {
		return fmt.Errorf("parse users file: %w", err)
	}
	return nil
}

// changePeople edits a copy, saves it, then makes it current.
func changePeople(edit func(*usersFile) error) error {
	usersMu.Lock()
	defer usersMu.Unlock()
	next := usersFile{Users: slices.Clone(people.Users), Passkeys: slices.Clone(people.Passkeys)}
	if err := edit(&next); err != nil {
		return err
	}
	data, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return err
	}
	path := dataPath("users.json")
	if err := os.WriteFile(path+".tmp", data, 0o600); err != nil {
		return fmt.Errorf("write users file: %w", err)
	}
	if err := os.Rename(path+".tmp", path); err != nil {
		return fmt.Errorf("replace users file: %w", err)
	}
	people = next
	return nil
}

// Identity is who a session belongs to and what it may do.
type Identity struct {
	ID       string   `json:"id"`
	Username string   `json:"username"`
	Owner    bool     `json:"owner"`
	ReadOnly bool     `json:"readOnly"`
	Projects []string `json:"projects"`
	// FromEnv: the login is set in .env until ProfileSave moves it.
	FromEnv bool `json:"fromEnv"`
	epoch   int
}

func (i Identity) CanSee(projectID string) bool {
	return i.Owner || projectID != "" && slices.Contains(i.Projects, projectID)
}

func identityOf(id string) (Identity, bool) {
	if id == OwnerID {
		who := Identity{ID: id, Username: ownerName(), Owner: true, Projects: []string{}, FromEnv: envPassword() != ""}
		if rec := ownerRecord.Load(); rec != nil && !who.FromEnv {
			who.epoch = rec.Epoch
		}
		return who, true
	}
	usersMu.RLock()
	defer usersMu.RUnlock()
	for _, u := range people.Users {
		if u.ID == id {
			return Identity{ID: id, Username: u.Username, ReadOnly: u.ReadOnly, Projects: slices.Clone(u.Projects), epoch: u.Epoch}, true
		}
	}
	return Identity{}, false
}

// checkUser verifies a limited admin's password and returns the user's ID.
func checkUser(username, password string) (string, bool) {
	usersMu.RLock()
	i := slices.IndexFunc(people.Users, func(u User) bool { return u.Username == username })
	if i < 0 {
		usersMu.RUnlock()
		return "", false
	}
	u := people.Users[i]
	usersMu.RUnlock()

	adminMu.Lock() // one hash at a time, like the owner's
	defer adminMu.Unlock()
	hash, err := hashPassword(password, u.Salt)
	return u.ID, err == nil && subtle.ConstantTimeCompare(hash, u.Hash) == 1
}

// UserInfo is what the owner sees of a limited admin.
type UserInfo struct {
	ID       string   `json:"id"`
	Username string   `json:"username"`
	ReadOnly bool     `json:"readOnly"`
	Projects []string `json:"projects"`
}

func Users() []UserInfo {
	usersMu.RLock()
	defer usersMu.RUnlock()
	out := []UserInfo{}
	for _, u := range people.Users {
		out = append(out, UserInfo{u.ID, u.Username, u.ReadOnly, append([]string{}, u.Projects...)})
	}
	return out
}

// UserSave creates a limited admin (empty id) or changes one. An empty
// password keeps the current one.
func UserSave(id, username, password string, readOnly bool, projects []string) error {
	return saveUser(id, username, password, func(u *User) { u.ReadOnly, u.Projects = readOnly, projects })
}

func saveUser(id, username, password string, edit func(*User)) error {
	username = strings.TrimSpace(username)
	if username == "" || username == ownerName() || (password == "" && id == "") || (password != "" && len(password) < 8) {
		return ErrUserInput
	}
	var salt, hash []byte
	if password != "" {
		var err error
		if salt, hash, err = newPassword(password); err != nil {
			return err
		}
	}
	return changePeople(func(f *usersFile) error {
		at := -1
		for i, u := range f.Users {
			if u.ID == id {
				at = i
			} else if u.Username == username {
				return ErrUserInput
			}
		}
		if at < 0 {
			if id != "" {
				return ErrBadRequest
			}
			raw := make([]byte, 8)
			if _, err := rand.Read(raw); err != nil {
				return err
			}
			f.Users = append(f.Users, User{ID: hex.EncodeToString(raw)})
			at = len(f.Users) - 1
		}
		u := &f.Users[at]
		u.Username = username
		edit(u)
		if hash != nil {
			u.Salt, u.Hash = salt, hash
			u.Epoch++
		}
		return nil
	})
}

// ProfileSave changes the signed-in user's own username and, unless it is
// empty, password. A new password ends their other sessions, so it returns a
// fresh one. A login from .env moves into admin.json and leaves that file.
func ProfileSave(who Identity, current, username, password string) (string, error) {
	if !who.Owner {
		if id, ok := checkUser(who.Username, current); !ok || id != who.ID {
			return "", ErrInvalidCredentials
		}
		if err := saveUser(who.ID, username, password, func(*User) {}); err != nil {
			return "", err
		}
		return newSession(who.ID)
	}

	if !checkCredentials(who.Username, current) {
		return "", ErrInvalidCredentials
	}
	username = strings.TrimSpace(username)
	taken := slices.ContainsFunc(Users(), func(u UserInfo) bool { return u.Username == username })
	if username == "" || taken || (password != "" && len(password) < 8) {
		return "", ErrUserInput
	}
	adminMu.Lock()
	defer adminMu.Unlock()
	var rec adminRecord
	if admin != nil {
		rec = *admin
	}
	rec.Username = username
	if password == "" && who.FromEnv {
		password = current
	}
	if password != "" {
		var err error
		if rec.Salt, rec.Hash, err = newPassword(password); err != nil {
			return "", err
		}
		rec.Epoch++
	}
	if err := saveAdmin(rec); err != nil {
		return "", err
	}
	if who.FromEnv { // last: until this works, the .env login stays valid
		found, err := config.RemoveFromDotEnv("ADMIN_PASSWORD", "ADMIN_USERNAME")
		if err != nil {
			return "", fmt.Errorf("remove the login from the settings file: %w", err)
		}
		if !found {
			return "", fmt.Errorf("%w: ADMIN_PASSWORD is not in the panel's .env file but in the system's environment. Remove it there and restart", ErrUserInput)
		}
		movedFromEnv.Store(true)
	}
	return newSession(who.ID)
}

func UserDelete(id string) error {
	return changePeople(func(f *usersFile) error {
		f.Users = slices.DeleteFunc(f.Users, func(u User) bool { return u.ID == id })
		f.Passkeys = slices.DeleteFunc(f.Passkeys, func(p Passkey) bool { return p.UserID == id && id != OwnerID })
		return nil
	})
}
