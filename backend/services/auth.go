package services

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"hector/backend/config"
)

var ErrInvalidCredentials = errors.New("wrong username or password")

const sessionTTL = 7 * 24 * time.Hour

// jwtSecret returns the configured secret or a process-random one (sessions
// then end at restart — fine for a single-admin panel, documented in .env.example).
var jwtSecretCache string

func jwtSecret() string {
	if jwtSecretCache != "" {
		return jwtSecretCache
	}
	if config.Cfg.JwtSecret != "" {
		jwtSecretCache = config.Cfg.JwtSecret
		return jwtSecretCache
	}
	raw := make([]byte, 32)
	_, _ = rand.Read(raw)
	jwtSecretCache = hex.EncodeToString(raw)
	return jwtSecretCache
}

// Login checks the owner, then the limited admins, and returns a signed session token.
func Login(username, password string) (string, error) {
	if checkCredentials(username, password) {
		return newSession(OwnerID)
	}
	if id, ok := checkUser(username, password); ok {
		return newSession(id)
	}
	return "", ErrInvalidCredentials
}

func newSession(userID string) (string, error) {
	who, ok := identityOf(userID)
	if !ok {
		return "", ErrInvalidCredentials
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"sub": who.ID,
		"epo": who.epoch,
		"iat": time.Now().Unix(),
		"exp": time.Now().Add(sessionTTL).Unix(),
	})
	return token.SignedString([]byte(jwtSecret()))
}

// CheckToken validates a session token and looks its user up, so a changed or
// deleted admin is affected at once.
func CheckToken(raw string) (Identity, error) {
	token, err := jwt.Parse(raw, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, errors.New("unexpected signing method")
		}
		return []byte(jwtSecret()), nil
	})
	if err != nil || !token.Valid {
		return Identity{}, ErrInvalidCredentials
	}
	claims, _ := token.Claims.(jwt.MapClaims)
	id, _ := claims["sub"].(string)
	epoch, _ := claims["epo"].(float64) // absent in tokens from older versions
	who, ok := identityOf(id)
	if !ok || who.epoch != int(epoch) {
		return Identity{}, ErrInvalidCredentials
	}
	return who, nil
}
