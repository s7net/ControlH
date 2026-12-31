package services

import (
	"context"
	"fmt"
	"log"
	"strconv"
	"strings"
	"time"
)

// The chat side of the bots: what people send and press, and what happens then.

type botUser struct {
	ID        int64  `json:"id"`
	FirstName string `json:"first_name"`
	Username  string `json:"username"`
}

type botMessage struct {
	ID   int64   `json:"message_id"`
	From botUser `json:"from"`
	Chat struct {
		ID   int64  `json:"id"`
		Type string `json:"type"`
	} `json:"chat"`
	Text string `json:"text"`
}

type botUpdate struct {
	ID       int64       `json:"update_id"`
	Message  *botMessage `json:"message"`
	Callback *struct {
		ID      string      `json:"id"`
		From    botUser     `json:"from"`
		Message *botMessage `json:"message"`
		Data    string      `json:"data"`
	} `json:"callback_query"`
}

// follow is a Hetzner action started from a chat.
type follow struct {
	project, name, server string
	serverID, actionID    int64
}

// a confirm button works this long, so an old one (or one replayed after a
// restart) never turns a server off
const confirmTTL = 2 * time.Minute

var followEvery = 3 * time.Second

var botCommands = []map[string]string{
	{"command": "start", "description": "خانه"},
	{"command": "servers", "description": "همه‌ی سرورها"},
	{"command": "invoices", "description": "فاکتورها"},
}

func sendBot(ctx context.Context, kind, token string, chat int64, s screen) error {
	return callBot(ctx, kind, token, "sendMessage", s.body(kind, chat), nil)
}

// editBot changes a message in place, or sends a new one when it is too old.
func editBot(ctx context.Context, kind, token string, chat, message int64, s screen) {
	body := s.body(kind, chat)
	body["message_id"] = message
	err := callBot(ctx, kind, token, "editMessageText", body, nil)
	if err != nil && !strings.Contains(err.Error(), "not modified") {
		err = sendBot(ctx, kind, token, chat, s)
		if err != nil {
			log.Printf("[bot] %s: %v", kind, err)
		}
	}
}

// turns counts what each person did, so a finished action does not replace
// the screen they moved on to. Guarded by botsMu.
var turns = map[string]int{}

func turn(kind string, chat int64, add int) int {
	botsMu.Lock()
	defer botsMu.Unlock()
	key := fmt.Sprint(kind, chat)
	turns[key] += add
	return turns[key]
}

func handleUpdate(bot context.Context, kind, token string, u botUpdate) {
	ctx, cancel := context.WithTimeout(bot, time.Minute)
	defer cancel()

	if m := u.Message; m != nil {
		if m.Chat.Type != "private" { // in a group anyone could press the buttons
			return
		}
		answer := func(s screen) {
			if err := sendBot(ctx, kind, token, m.Chat.ID, s); err != nil {
				log.Printf("[bot] %s: %v", kind, err)
			}
		}
		code, hasCode := strings.CutPrefix(m.Text, "/start ")
		if hasCode && link(kind, strings.TrimSpace(code), BotChat{ID: m.Chat.ID, Name: chatName(m.From)}) {
			answer(screen{text: "✅ " + bold("وصل شد") + "\n\nاز این به بعد خاموش شدن سرورها، ترافیک رو به پایان و فاکتورها را همین‌جا خبر می‌دهم."})
		} else if !linked(kind, m.Chat.ID) {
			answer(screen{text: "🔒 " + bold("این ربات خصوصی است") + "\n\nبرای وصل شدن، در پنل به Profile و بعد Bots بروید، Link a person را بزنید و کد را این‌جا بفرستید."})
			return
		}
		turn(kind, m.Chat.ID, 1)
		switch text := strings.TrimSpace(m.Text); {
		case text == "/servers":
			answer(serversScreen(ctx, "*", 0))
		case text == "/invoices":
			answer(invoicesScreen(""))
		case text == "" || strings.HasPrefix(text, "/"):
			answer(homeScreen(ctx))
		default:
			answer(searchScreen(ctx, text))
		}
		return
	}

	q := u.Callback
	if q == nil || q.Message == nil || q.Message.Chat.ID != q.From.ID || !linked(kind, q.From.ID) {
		return
	}
	now := turn(kind, q.From.ID, 1)
	// stops the button's spinner; old Bale apps do not know it
	_ = callBot(ctx, kind, token, "answerCallbackQuery", map[string]any{"callback_query_id": q.ID}, nil)
	s := press(ctx, q.Data, time.Now())
	editBot(ctx, kind, token, q.From.ID, q.Message.ID, s)
	if s.follow != nil {
		go followAction(bot, kind, token, q.From.ID, q.Message.ID, s.follow, now)
	}
}

func chatName(u botUser) string {
	if u.Username != "" {
		return strings.TrimSpace(u.FirstName + " @" + u.Username)
	}
	return u.FirstName
}

// press answers a button:
//
//	h                         home
//	n                         invoices
//	s:PROJECT[:PAGE]          its servers, * = of all projects
//	v:PROJECT:ID              one server
//	i:PROJECT:DATE            the invoice of that day is paid
//	a:PROJECT:ID:ACTION       ask, or do what needs no question
//	y:PROJECT:ID:ACTION:UNIX  yes, asked at UNIX
func press(ctx context.Context, data string, now time.Time) screen {
	p := strings.Split(data, ":")
	switch {
	case p[0] == "n":
		return invoicesScreen("")
	case p[0] == "s" && len(p) > 1:
		page := 0
		if len(p) > 2 {
			page, _ = strconv.Atoi(p[2])
		}
		return serversScreen(ctx, p[1], page)
	case len(p) < 3:
		return homeScreen(ctx)
	case p[0] == "i":
		if acc, ok := accountStore.Get(p[1]); !ok || acc.InvoicePaid < p[2] { // an old button must not undo a newer tick
			if _, err := accountStore.Update(ctx, p[1], "", "", "", false, nil, nil, &p[2]); err != nil {
				return errorScreen(err, "n")
			}
		}
		return invoicesScreen("✅ پرداخت «" + projectName(p[1]) + "» ثبت شد.")
	}
	id, err := strconv.ParseInt(p[2], 10, 64)
	if err != nil {
		return homeScreen(ctx)
	}
	switch {
	case p[0] == "v":
		return serverScreen(ctx, p[1], id, "")
	case p[0] == "a" && len(p) == 4, p[0] == "y" && len(p) == 5:
		act, ok := botActions[p[3]]
		if !ok {
			break
		}
		if p[0] == "a" && act.warn != "" {
			return askScreen(ctx, p[1], id, p[3], now)
		}
		if p[0] == "y" {
			asked, err := strconv.ParseInt(p[4], 10, 64)
			if age := now.Sub(time.Unix(asked, 0)); err != nil || age < -confirmTTL || age > confirmTTL {
				return serverScreen(ctx, p[1], id, "⌛️ این تأیید قدیمی شده بود و کاری انجام نشد.")
			}
		}
		return doAction(ctx, p[1], id, p[3], now)
	}
	return homeScreen(ctx)
}

func doAction(ctx context.Context, project string, id int64, name string, now time.Time) screen {
	accID, c, err := clientFor(project)
	if err != nil {
		return errorScreen(err, "h")
	}
	srv, err := c.Server(ctx, id)
	if err != nil {
		return errorScreen(err, "s:"+accID)
	}
	var payload map[string]any
	if name == "create_image" {
		payload = map[string]any{"type": "snapshot", "description": "ControlH bot " + now.UTC().Format("2006-01-02 15:04")}
	}
	res, err := ServerAction(ctx, accID, id, name, payload)
	if err != nil {
		return serverScreen(ctx, accID, id, "⚠️ "+botActions[name].title+" انجام نشد: "+err.Error())
	}
	return progressScreen(&follow{accID, name, srv.Name, id, res.Action.ID}, res.Action.Progress)
}

// followAction keeps the message current until the action is over. Someone who
// moved on meanwhile gets the result as a new message.
func followAction(ctx context.Context, kind, token string, chat, message int64, f *follow, started int) {
	act := botActions[f.name]
	began, shown, failures := time.Now(), -1, 0
	result := ""
	for result == "" {
		pause := followEvery
		if time.Since(began) > time.Minute {
			pause *= 5 // a snapshot of a big disk takes long
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(pause):
		}
		a, err := Action(ctx, f.project, f.actionID)
		switch {
		case err != nil:
			if failures++; failures > 5 {
				result = "⚠️ نتیجه‌ی " + act.title + " معلوم نشد. وضعیت سرور را نگاه کنید."
			}
		case a.Status == "error":
			result = "⚠️ " + act.title + " انجام نشد: " + a.ErrorMessage
		case a.Status == "success":
			result = "✅ " + act.done
			if f.name == "shutdown" && !turnedOff(ctx, f) {
				result = "⚠️ درخواست خاموش شدن رسید، ولی سرور هنوز روشن است. اگر خاموش نشد، قطع برق را بزنید."
			}
		case time.Since(began) > time.Hour:
			result = "⏳ " + act.title + " هنوز تمام نشده است. بعداً دوباره نگاه کنید."
		case a.Progress != shown && turn(kind, chat, 0) == started:
			shown = a.Progress
			editBot(ctx, kind, token, chat, message, progressScreen(f, a.Progress))
		}
	}
	if turn(kind, chat, 0) == started {
		editBot(ctx, kind, token, chat, message, serverScreen(ctx, f.project, f.serverID, result))
		return
	}
	s := screen{text: bold(f.server) + "\n" + result, keys: [][]button{{btn("مشاهده‌ی سرور", fmt.Sprintf("v:%s:%d", f.project, f.serverID))}}}
	if err := sendBot(ctx, kind, token, chat, s); err != nil {
		log.Printf("[bot] %s: %v", kind, err)
	}
}

// turnedOff waits for the operating system: Hetzner only passes the signal on.
func turnedOff(ctx context.Context, f *follow) bool {
	for range 20 {
		if _, c, err := clientFor(f.project); err == nil {
			if srv, err := c.Server(ctx, f.serverID); err == nil && srv.Status == "off" {
				return true
			}
		}
		select {
		case <-ctx.Done():
			return false
		case <-time.After(followEvery):
		}
	}
	return false
}
