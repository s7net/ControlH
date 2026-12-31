package services

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"maps"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"hector/backend/accounts"
	"hector/backend/config"
	"hector/backend/hetzner"
)

// A Telegram and a Bale bot (the two share one API). People linked with a
// one-time code get alerts and manage servers from the chat (botchat.go, botscreens.go).

var (
	botKinds  = []string{"telegram", "bale"}
	botAPI    = map[string]string{"telegram": "https://api.telegram.org", "bale": "https://tapi.bale.ai"}
	botTokens = regexp.MustCompile(`^\d+:[\w-]{20,}$`)

	ErrBotInput = errors.New("this is not a bot token; it looks like 123456:ABC…")
	ErrBot      = errors.New("the bot did not answer")
)

const (
	botCodeTTL = 15 * time.Minute
	botPoll    = 25 // seconds one getUpdates call waits for news
)

type BotChat struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

type botRecord struct {
	Token    string    `json:"token"`
	Username string    `json:"username"`
	Chats    []BotChat `json:"chats"`
}

type botsFile struct {
	Bots map[string]botRecord `json:"bots"`
	// Sent remembers alerts that must not repeat: what → the period it was sent for.
	Sent map[string]string `json:"sent"`
}

type botState struct {
	stop      context.CancelFunc
	err       string
	code      string
	codeUntil time.Time
}

var (
	botsMu   sync.Mutex
	botsData botsFile
	botsLive = map[string]*botState{}
)

// InitBots loads data/bots.json, starts the bots and the alerts.
func InitBots() error {
	raw, err := os.ReadFile(dataPath("bots.json"))
	if err != nil && !os.IsNotExist(err) {
		return fmt.Errorf("read bots file: %w", err)
	}
	botsMu.Lock()
	defer botsMu.Unlock()
	botsData = botsFile{}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &botsData); err != nil {
			return fmt.Errorf("parse bots file: %w", err)
		}
	}
	for _, kind := range botKinds {
		startBot(kind)
	}
	go watchServers()
	return nil
}

// changeBots edits a copy, saves it, then makes it current. Needs botsMu.
func changeBots(edit func(*botsFile)) error {
	next := botsFile{Bots: map[string]botRecord{}, Sent: map[string]string{}}
	maps.Copy(next.Bots, botsData.Bots)
	maps.Copy(next.Sent, botsData.Sent)
	edit(&next)
	data, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return err
	}
	path := dataPath("bots.json")
	if err := os.WriteFile(path+".tmp", data, 0o600); err != nil {
		return fmt.Errorf("write bots file: %w", err)
	}
	if err := os.Rename(path+".tmp", path); err != nil {
		return fmt.Errorf("replace bots file: %w", err)
	}
	botsData = next
	return nil
}

// BotInfo is what the owner sees; the token never goes back to the browser.
type BotInfo struct {
	Kind      string    `json:"kind"`
	TokenHint string    `json:"tokenHint"` // "" = not set up
	Username  string    `json:"username"`
	Chats     []BotChat `json:"chats"`
	Error     string    `json:"error"`
}

func Bots() []BotInfo {
	botsMu.Lock()
	defer botsMu.Unlock()
	out := []BotInfo{}
	for _, kind := range botKinds {
		info := BotInfo{Kind: kind, Chats: []BotChat{}}
		if rec, ok := botsData.Bots[kind]; ok {
			info.TokenHint, info.Username = accounts.TokenHint(rec.Token), rec.Username
			info.Chats = append(info.Chats, rec.Chats...)
		}
		if live := botsLive[kind]; live != nil {
			info.Error = live.err
		}
		out = append(out, info)
	}
	return out
}

// BotSave checks the token with the messenger, then starts the bot. Another
// token means another bot, which nobody is linked to yet.
func BotSave(ctx context.Context, kind, token string) error {
	token = strings.TrimSpace(token)
	if botAPI[kind] == "" || !botTokens.MatchString(token) {
		return ErrBotInput
	}
	var me struct {
		Username string `json:"username"`
	}
	if err := callBot(ctx, kind, token, "getMe", nil, &me); err != nil {
		return err
	}
	botsMu.Lock()
	defer botsMu.Unlock()
	err := changeBots(func(f *botsFile) {
		rec := f.Bots[kind]
		if rec.Token != token {
			rec.Chats = nil
		}
		rec.Token, rec.Username = token, me.Username
		f.Bots[strings.Clone(kind)] = rec // kind aliases a fiber request buffer
	})
	if err == nil {
		startBot(kind)
	}
	return err
}

func BotDelete(kind string) error {
	botsMu.Lock()
	defer botsMu.Unlock()
	if err := changeBots(func(f *botsFile) { delete(f.Bots, kind) }); err != nil {
		return err
	}
	startBot(kind)
	return nil
}

// BotCode makes the one-time code that links the next person who sends it.
func BotCode(kind string) (string, error) {
	botsMu.Lock()
	defer botsMu.Unlock()
	live := botsLive[kind]
	if live == nil {
		return "", ErrBadRequest
	}
	live.code, live.codeUntil = rand.Text()[:16], time.Now().Add(botCodeTTL)
	return live.code, nil
}

func BotUnlink(kind string, chat int64) error {
	botsMu.Lock()
	defer botsMu.Unlock()
	rec, ok := botsData.Bots[kind]
	if !ok {
		return ErrBadRequest
	}
	return changeBots(func(f *botsFile) {
		rec.Chats = slices.DeleteFunc(slices.Clone(rec.Chats), func(c BotChat) bool { return c.ID == chat })
		f.Bots[strings.Clone(kind)] = rec
	})
}

// BotTest sends a message to everyone linked to the bot.
func BotTest(ctx context.Context, kind string) error {
	botsMu.Lock()
	rec := botsData.Bots[kind]
	botsMu.Unlock()
	if len(rec.Chats) == 0 {
		return ErrBadRequest
	}
	for _, chat := range rec.Chats {
		if err := sendBot(ctx, kind, rec.Token, chat.ID, screen{text: "✅ " + bold("اتصال برقرار است") + "\nهشدارهای ControlH همین‌جا می‌آیند."}); err != nil {
			return err
		}
	}
	return nil
}

func linked(kind string, chat int64) bool {
	botsMu.Lock()
	defer botsMu.Unlock()
	return slices.ContainsFunc(botsData.Bots[kind].Chats, func(c BotChat) bool { return c.ID == chat })
}

// link accepts a code once.
func link(kind, code string, chat BotChat) bool {
	botsMu.Lock()
	defer botsMu.Unlock()
	live := botsLive[kind]
	if live == nil || live.code == "" || time.Now().After(live.codeUntil) ||
		subtle.ConstantTimeCompare([]byte(code), []byte(live.code)) != 1 {
		return false
	}
	rec := botsData.Bots[kind]
	if !slices.ContainsFunc(rec.Chats, func(c BotChat) bool { return c.ID == chat.ID }) {
		rec.Chats = append(slices.Clone(rec.Chats), chat)
	}
	if err := changeBots(func(f *botsFile) { f.Bots[kind] = rec }); err != nil {
		log.Printf("[bot] %s: %v", kind, err)
		return false
	}
	live.code = ""
	return true
}

// startBot replaces the running bot with the saved one, if any. Needs botsMu.
func startBot(kind string) {
	if live := botsLive[kind]; live != nil {
		live.stop()
		delete(botsLive, kind)
	}
	rec, ok := botsData.Bots[kind]
	if !ok {
		return
	}
	ctx, stop := context.WithCancel(context.Background())
	live := &botState{stop: stop}
	kind = strings.Clone(kind)
	botsLive[kind] = live
	go pollBot(ctx, kind, rec.Token, live)
}

func pollBot(ctx context.Context, kind, token string, live *botState) {
	_ = callBot(ctx, kind, token, "setMyCommands", map[string]any{"commands": botCommands}, nil) // only a convenience
	var offset int64
	for ctx.Err() == nil {
		began := time.Now()
		var news []botUpdate
		err := callBot(ctx, kind, token, "getUpdates", map[string]any{"offset": offset, "timeout": botPoll}, &news)
		if ctx.Err() != nil {
			return
		}
		botsMu.Lock()
		if err == nil {
			live.err = ""
		} else {
			live.err = err.Error()
		}
		botsMu.Unlock()
		for _, u := range news {
			offset = u.ID + 1
			handleUpdate(ctx, kind, token, u)
		}
		pause := time.Duration(0)
		if err != nil {
			pause = 10 * time.Second
		} else if len(news) == 0 && time.Since(began) < time.Second {
			pause = 2 * time.Second // a server that does not wait for news
		}
		select {
		case <-ctx.Done():
		case <-time.After(pause):
		}
	}
}

// botClient: Telegram goes through PROXY_URL like Hetzner does; Bale is
// reached directly, as it may not answer foreign proxies.
var botClient = sync.OnceValues(func() (map[string]*http.Client, error) {
	out := map[string]*http.Client{}
	for kind, proxy := range map[string]string{"telegram": config.Cfg.Proxy, "bale": ""} {
		transport, err := hetzner.Transport(proxy)
		if err != nil {
			return nil, err
		}
		out[kind] = &http.Client{Timeout: (botPoll + 15) * time.Second, Transport: transport}
	}
	return out, nil
})

func callBot(ctx context.Context, kind, token, method string, body, out any) error {
	clients, err := botClient()
	if err != nil {
		return fmt.Errorf("%w: %w", ErrBot, err)
	}
	data, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, botAPI[kind]+"/bot"+token+"/"+method, bytes.NewReader(data))
	if err != nil {
		return ErrBotInput
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := clients[kind].Do(req)
	if err != nil {
		var u *url.Error
		if errors.As(err, &u) {
			err = u.Err // the URL in it carries the token
		}
		return fmt.Errorf("%w: %v", ErrBot, err)
	}
	defer res.Body.Close()
	var answer struct {
		OK          bool            `json:"ok"`
		Description string          `json:"description"`
		Result      json.RawMessage `json:"result"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&answer); err != nil {
		return fmt.Errorf("%w: HTTP %d", ErrBot, res.StatusCode)
	}
	if !answer.OK {
		return fmt.Errorf("%w: %s", ErrBot, answer.Description)
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(answer.Result, out)
}
