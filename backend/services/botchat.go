package services

import (
	"cmp"
	"context"
	"fmt"
	"log"
	"slices"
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

// mayPress: a chat can do what its admin can do in the panel.
func mayPress(who Identity, data string) bool {
	p := strings.Split(data, ":")
	switch {
	case len(p) < 2, data == "s:*", strings.HasPrefix(data, "s:*:"):
		return true
	case !who.CanSee(p[1]):
		return false
	case p[0] == "i":
		return who.Owner
	case p[0] == "a", p[0] == "y", p[0] == "m", p[0] == "w":
		return !who.ReadOnly
	}
	return true
}

// forUser leaves out the buttons that would be refused.
func (s screen) forUser(who Identity) screen {
	var keys [][]button
	for _, row := range s.keys {
		row = slices.DeleteFunc(slices.Clone(row), func(b button) bool { return !mayPress(who, b.Data) })
		if len(row) > 0 {
			keys = append(keys, row)
		}
	}
	s.keys = keys
	return s
}

func handleUpdate(bot context.Context, kind, token string, u botUpdate) {
	ctx, cancel := context.WithTimeout(bot, time.Minute)
	defer cancel()

	if m := u.Message; m != nil {
		if m.Chat.Type != "private" { // in a group anyone could press the buttons
			return
		}
		var who Identity
		answer := func(s screen) {
			swapWait(kind, m.Chat.ID, s.ask)
			if err := sendBot(ctx, kind, token, m.Chat.ID, s.forUser(who)); err != nil {
				log.Printf("[bot] %s: %v", kind, err)
			}
		}
		sent, hasCode := strings.CutPrefix(m.Text, "/start ")
		linked := hasCode && link(kind, strings.TrimSpace(sent), BotChat{ID: m.Chat.ID, Name: chatName(m.From)})
		var known bool
		who, known = chatUser(kind, m.Chat.ID)
		if linked && known {
			answer(screen{doc: []string{"✅ " + bold(who.Username) + " وصل شد\n\nاز این به بعد خاموش شدن سرورها، ترافیک رو به پایان و فاکتورها را همین‌جا خبر می‌دهم.\n\nدکمه‌های پایین صفحه همیشه در دسترس‌اند."}, menu: true})
		} else if !known {
			title := "🔒 " + bold("این ربات خصوصی است")
			if hasCode {
				title = "⌛️ " + bold("این لینک دیگر کار نمی‌کند")
			}
			answer(screen{
				doc: []string{title + "\n\nدر پنل، از بخش Profile و بعد Bots یک لینک تازه بگیرید. لینک ۵ دقیقه و یک بار کار می‌کند.\n\nیا این شناسه‌ی عددی را همان‌جا وارد کنید:\n" + code(strconv.FormatInt(m.Chat.ID, 10))},
				keys: [][]button{{{Text: "📋 کپی شناسه", Copy: &copyText{strconv.FormatInt(m.Chat.ID, 10)}}}},
			})
			return
		}
		turn(kind, m.Chat.ID, 1)
		text := strings.TrimSpace(m.Text)
		question, asked := swapWait(kind, m.Chat.ID, nil)
		if text == "/start" { // for those who linked before there was a menu, or lost it
			answer(screen{doc: []string{"سلام " + who.Username + " 👋"}, menu: true})
		}
		_ = callBot(ctx, kind, token, "sendChatAction", map[string]any{"chat_id": m.Chat.ID, "action": "typing"}, nil)
		switch {
		case text == "/servers", text == menuServers:
			answer(serversScreen(ctx, who, "*", 0))
		case text == "/invoices", text == menuInvoices:
			answer(invoicesScreen(who, ""))
		case text == "", text == menuHome, strings.HasPrefix(text, "/"):
			answer(homeScreen(who))
		case asked:
			s := typedScreen(ctx, who, question, text, time.Now())
			answer(s)
			if s.secret != nil {
				answer(*s.secret)
			}
			if s.follow != nil { // no turn is -1: the end is always a new message
				go followAction(bot, kind, token, m.Chat.ID, 0, s.follow, -1, who)
			}
		default:
			answer(searchScreen(ctx, who, text))
		}
		return
	}

	q := u.Callback
	if q == nil || q.Message == nil || q.Message.Chat.ID != q.From.ID {
		return
	}
	who, ok := chatUser(kind, q.From.ID)
	if !ok {
		return
	}
	now := turn(kind, q.From.ID, 1)
	// stops the button's spinner; old Bale apps do not know it
	_ = callBot(ctx, kind, token, "answerCallbackQuery", map[string]any{"callback_query_id": q.ID}, nil)
	if q.Data == "x" {
		if err := callBot(ctx, kind, token, "deleteMessage", map[string]any{"chat_id": q.From.ID, "message_id": q.Message.ID}, nil); err != nil {
			log.Printf("[bot] %s: %v", kind, err)
		}
		return
	}
	s := press(ctx, who, q.Data, time.Now()).forUser(who)
	swapWait(kind, q.From.ID, s.ask)
	editBot(ctx, kind, token, q.From.ID, q.Message.ID, s)
	if s.secret != nil {
		if err := sendBot(ctx, kind, token, q.From.ID, *s.secret); err != nil {
			log.Printf("[bot] %s: %v", kind, err)
		}
	}
	if s.follow != nil {
		go followAction(bot, kind, token, q.From.ID, q.Message.ID, s.follow, now, who)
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
//	u:PROJECT:ID[:RANGE]      what it used
//	l:PROJECT:ID              its last actions
//	m:PROJECT:ID              manage it
//	w:PROJECT:ID:WHAT[:ARG]   a choice, or a question answered by typing
//	a:PROJECT:ID:ACTION[:ARG] ask, or do what needs no question
//	y:PROJECT:ID:ACTION:UNIX[:ARG]  yes, asked at UNIX
//	x                         delete this message
var noAccess = screen{doc: []string{"🔒 حساب شما به این کار یا این پروژه دسترسی ندارد."}, keys: [][]button{{btn("خانه", "h")}}}

func press(ctx context.Context, who Identity, data string, now time.Time) screen {
	if !mayPress(who, data) {
		return noAccess
	}
	p := strings.Split(data, ":")
	switch {
	case p[0] == "n":
		return invoicesScreen(who, "")
	case p[0] == "s" && len(p) > 1:
		page := 0
		if len(p) > 2 {
			page, _ = strconv.Atoi(p[2])
		}
		return serversScreen(ctx, who, p[1], page)
	case len(p) < 3:
		return homeScreen(who)
	case p[0] == "i":
		if acc, ok := accountStore.Get(p[1]); !ok || acc.InvoicePaid < p[2] { // an old button must not undo a newer tick
			if _, err := accountStore.Update(ctx, p[1], "", "", "", false, nil, nil, &p[2]); err != nil {
				return errorScreen(err, "n")
			}
		}
		return invoicesScreen(who, "✅ پرداخت «" + projectName(p[1]) + "» ثبت شد.")
	}
	id, err := strconv.ParseInt(p[2], 10, 64)
	if err != nil {
		return homeScreen(who)
	}
	part := func(i int) string {
		if i < len(p) {
			return p[i]
		}
		return ""
	}
	switch p[0] {
	case "v":
		return serverScreen(ctx, p[1], id, "")
	case "u":
		return usageScreen(ctx, p[1], id, part(3))
	case "l":
		return historyScreen(ctx, p[1], id)
	case "m":
		return manageScreen(ctx, p[1], id)
	case "w":
		return wantScreen(ctx, p[1], id, part(3), part(4), now)
	case "a", "y":
		act, ok := botActions[part(3)]
		arg := part(4)
		if p[0] == "y" {
			arg = part(5)
		}
		if !ok || act.typed || (p[3] == "rescale") != (arg != "") {
			break
		}
		if p[0] == "a" && act.warn != "" {
			return askScreen(ctx, p[1], id, p[3], arg, now)
		}
		if p[0] == "y" {
			asked, err := strconv.ParseInt(part(4), 10, 64)
			if age := now.Sub(time.Unix(asked, 0)); err != nil || age < -confirmTTL || age > confirmTTL {
				return serverScreen(ctx, p[1], id, "⌛️ این تأیید قدیمی شده بود و کاری انجام نشد.")
			}
		}
		return doAction(ctx, p[1], id, p[3], arg, now)
	}
	return homeScreen(who)
}

func doAction(ctx context.Context, project string, id int64, name, arg string, now time.Time) screen {
	accID, c, err := clientFor(project)
	if err != nil {
		return errorScreen(err, "h")
	}
	srv, err := c.Server(ctx, id)
	if err != nil {
		return errorScreen(err, "s:"+accID)
	}
	var payload map[string]any
	switch name {
	case "create_image":
		payload = map[string]any{"type": "snapshot", "description": "ControlH bot " + now.UTC().Format("2006-01-02 15:04")}
	case "lock_on", "lock_off":
		payload = map[string]any{"delete": name == "lock_on", "rebuild": name == "lock_on"}
	case "rescue_on":
		payload = map[string]any{"type": "linux64"}
	case "rebuild":
		payload = map[string]any{"image": arg}
	}
	res := &ActionResult{}
	switch name {
	case "delete":
		res.Action, err = ServerDelete(ctx, accID, id)
	case "rescale":
		_, err = Rescale(ctx, accID, id, arg, false)
	default:
		res, err = ServerAction(ctx, accID, id, cmp.Or(botActions[name].api, name), payload)
	}
	if err != nil {
		return serverScreen(ctx, accID, id, "⚠️ "+botActions[name].title+" انجام نشد: "+err.Error())
	}
	s := progressScreen(&follow{accID, name, srv.Name, id, res.Action.ID}, res.Action.Progress)
	if res.RootPassword != "" {
		secret := passwordScreen(srv.Name, res.RootPassword)
		s.secret = &secret
	}
	return s
}

// followAction keeps the message current until the action is over. Someone who
// moved on meanwhile gets the result as a new message.
func followAction(ctx context.Context, kind, token string, chat, message int64, f *follow, started int, who Identity) {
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
		a, err := followed(ctx, f)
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
				result = "⚠️ درخواست خاموش شدن رسید، ولی سرور هنوز روشن است. اگر خاموش نشد، از بخش مدیریت قطع برق را بزنید."
			}
		case time.Since(began) > time.Hour:
			result = "⏳ " + act.title + " هنوز تمام نشده است. بعداً دوباره نگاه کنید."
		case a.Progress != shown && turn(kind, chat, 0) == started:
			shown = a.Progress
			editBot(ctx, kind, token, chat, message, progressScreen(f, a.Progress))
		}
	}
	if turn(kind, chat, 0) == started {
		editBot(ctx, kind, token, chat, message, serverScreen(ctx, f.project, f.serverID, result).forUser(who))
		return
	}
	s := screen{doc: []string{bold(f.server) + "\n" + result}, keys: [][]button{{btn("مشاهده‌ی سرور", fmt.Sprintf("v:%s:%d", f.project, f.serverID))}}}
	if f.name == "delete" {
		s.keys = [][]button{{btn("بازگشت به "+projectName(f.project), "s:"+f.project)}}
	}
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
