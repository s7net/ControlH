package services

import (
	"context"
	"fmt"
	"log"
	"strconv"
	"strings"
	"time"

	"hector/backend/accounts"
	"hector/backend/hetzner"
)

// The chat side of the bots: screens with buttons, one message that changes.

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

type button struct {
	Text string `json:"text"`
	Data string `json:"callback_data"` // at most 64 bytes
}

type screen struct {
	text string
	keys [][]button
}

func (s screen) body(chat int64) map[string]any {
	b := map[string]any{"chat_id": chat, "text": s.text}
	if s.keys != nil {
		b["reply_markup"] = map[string]any{"inline_keyboard": s.keys}
	}
	return b
}

func sendBot(ctx context.Context, kind, token string, chat int64, s screen) error {
	return callBot(ctx, kind, token, "sendMessage", s.body(chat), nil)
}

const (
	// a confirm button works this long, so an old one (or one replayed after
	// a restart) never turns a server off
	confirmTTL = 2 * time.Minute
	// shortcut: a list shows this many buttons, add pages when someone has more
	maxButtons = 80
)

var botActions = map[string]struct{ label, ask string }{
	"poweron":      {"▶️ روشن کردن", ""},
	"reboot":       {"🔄 ریبوت", "سرور «%s» ریبوت شود؟"},
	"shutdown":     {"⏹ خاموش کردن", "سرور «%s» خاموش شود؟"},
	"poweroff":     {"⚡️ قطع برق", "برق سرور «%s» یک‌باره قطع شود؟ داده‌ی ذخیره‌نشده از بین می‌رود."},
	"create_image": {"📸 اسنپ‌شات", "از سرور «%s» اسنپ‌شات گرفته شود؟ فضای آن در هتزنر هزینه دارد."},
}

func handleUpdate(ctx context.Context, kind, token string, u botUpdate) {
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	report := func(err error) {
		if err != nil {
			log.Printf("[bot] %s: %v", kind, err)
		}
	}

	if m := u.Message; m != nil {
		if m.Chat.Type != "private" { // in a group anyone could press the buttons
			return
		}
		if code, ok := strings.CutPrefix(m.Text, "/start "); ok && link(kind, strings.TrimSpace(code), BotChat{ID: m.Chat.ID, Name: chatName(m.From)}) {
			report(sendBot(ctx, kind, token, m.Chat.ID, screen{text: "✅ وصل شد. از این به بعد هشدارها همین‌جا می‌آیند."}))
		} else if !linked(kind, m.Chat.ID) {
			report(sendBot(ctx, kind, token, m.Chat.ID, screen{text: "این ربات خصوصی است. از صفحه‌ی Bots در پنل یک کد تازه بگیرید و این‌جا بفرستید."}))
			return
		}
		report(sendBot(ctx, kind, token, m.Chat.ID, projectsScreen()))
		return
	}

	q := u.Callback
	if q == nil || q.Message == nil || q.Message.Chat.ID != q.From.ID || !linked(kind, q.From.ID) {
		return
	}
	// stops the button's spinner; old Bale apps do not know it
	_ = callBot(ctx, kind, token, "answerCallbackQuery", map[string]any{"callback_query_id": q.ID}, nil)
	body := press(ctx, q.Data, time.Now()).body(q.From.ID)
	body["message_id"] = q.Message.ID
	if err := callBot(ctx, kind, token, "editMessageText", body, nil); err != nil && !strings.Contains(err.Error(), "not modified") {
		delete(body, "message_id") // too old to edit
		report(callBot(ctx, kind, token, "sendMessage", body, nil))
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
//	p                         projects
//	s:PROJECT                 its servers
//	v:PROJECT:ID              one server
//	i:PROJECT:DATE            the invoice of that day is paid
//	a:PROJECT:ID:ACTION       ask, or do what needs no question
//	y:PROJECT:ID:ACTION:UNIX  yes, asked at UNIX
func press(ctx context.Context, data string, now time.Time) screen {
	p := strings.Split(data, ":")
	if len(p) == 2 && p[0] == "s" {
		return serversScreen(ctx, p[1])
	}
	if len(p) < 3 {
		return projectsScreen()
	}
	if p[0] == "i" {
		if acc, ok := accountStore.Get(p[1]); !ok || acc.InvoicePaid < p[2] { // an old button must not undo a newer tick
			if _, err := accountStore.Update(ctx, p[1], "", "", "", false, nil, nil, &p[2]); err != nil {
				return errorScreen(err, "p")
			}
		}
		return screen{"✅ فاکتور پروژه‌ی «" + projectName(p[1]) + "» پرداخت‌شده ثبت شد.", [][]button{{{"📁 پروژه‌ها", "p"}}}}
	}
	id, err := strconv.ParseInt(p[2], 10, 64)
	if err != nil {
		return projectsScreen()
	}
	switch {
	case p[0] == "v":
		return serverScreen(ctx, p[1], id, "")
	case p[0] == "a" && len(p) == 4, p[0] == "y" && len(p) == 5:
		act, ok := botActions[p[3]]
		if !ok {
			return projectsScreen()
		}
		if p[0] == "a" && act.ask != "" {
			return askScreen(ctx, p[1], id, p[3], now)
		}
		if p[0] == "y" {
			asked, err := strconv.ParseInt(p[4], 10, 64)
			if age := now.Sub(time.Unix(asked, 0)); err != nil || age < -confirmTTL || age > confirmTTL {
				return serverScreen(ctx, p[1], id, "⌛️ این تأیید قدیمی شده بود و کاری انجام نشد.")
			}
		}
		var payload map[string]any
		if p[3] == "create_image" {
			payload = map[string]any{"type": "snapshot", "description": "ControlH bot " + now.UTC().Format("2006-01-02 15:04")}
		}
		if _, err := ServerAction(ctx, p[1], id, p[3], payload); err != nil {
			return serverScreen(ctx, p[1], id, "❌ انجام نشد: "+err.Error())
		}
		return serverScreen(ctx, p[1], id, "✅ درخواست «"+act.label+"» فرستاده شد. چند لحظه بعد به‌روز کنید.")
	}
	return projectsScreen()
}

func projectsScreen() screen {
	s := screen{text: "📁 پروژه‌ها", keys: [][]button{}}
	for i, a := range Accounts() {
		if i == maxButtons {
			s.text += fmt.Sprintf("\nفقط %d مورد اول نشان داده شده است.", maxButtons)
			break
		}
		label := a.Name
		if a.InvoiceDay > 0 {
			label += " · فاکتور " + invoiceState(accounts.Account{InvoiceDay: a.InvoiceDay, InvoicePaid: a.InvoicePaid}, time.Now())
		}
		s.keys = append(s.keys, []button{{label, "s:" + a.ID}})
	}
	if len(s.keys) == 0 {
		s.text = "هنوز پروژه‌ای در پنل نیست."
	}
	return s
}

func projectName(id string) string {
	a, _ := accountStore.Get(id)
	return a.Name
}

func errorScreen(err error, back string) screen {
	return screen{"❌ " + err.Error(), [][]button{{{"⬅️ برگشت", back}}}}
}

func serversScreen(ctx context.Context, project string) screen {
	accID, c, err := clientFor(project)
	if err != nil {
		return errorScreen(err, "p")
	}
	list, err := c.Servers(ctx)
	if err != nil {
		return errorScreen(err, "p")
	}
	s := screen{text: fmt.Sprintf("🖥 سرورهای %s (%d)", projectName(accID), len(list))}
	for i, srv := range list {
		if i == maxButtons {
			s.text += fmt.Sprintf("\nفقط %d مورد اول نشان داده شده است.", maxButtons)
			break
		}
		s.keys = append(s.keys, []button{{statusMark(srv.Status) + " " + srv.Name, fmt.Sprintf("v:%s:%d", accID, srv.ID)}})
	}
	s.keys = append(s.keys, []button{{"⬅️ پروژه‌ها", "p"}, {"🔃 به‌روزرسانی", "s:" + accID}})
	return s
}

func statusMark(status string) string {
	switch status {
	case "running":
		return "🟢"
	case "off":
		return "🔴"
	}
	return "🟡"
}

func serverScreen(ctx context.Context, project string, id int64, note string) screen {
	accID, c, err := clientFor(project)
	if err != nil {
		return errorScreen(err, "p")
	}
	srv, err := c.Server(ctx, id)
	if err != nil {
		return errorScreen(err, "s:"+accID)
	}
	idx, _ := prices(ctx, accID, c)
	item := toFleetItem(*srv, idx, hetzner.Action{}, nil)

	lines := []string{}
	if note != "" {
		lines = append(lines, note, "")
	}
	state := map[string]string{"running": "روشن", "off": "خاموش"}[srv.Status]
	if state == "" {
		state = srv.Status
	}
	lines = append(lines,
		statusMark(srv.Status)+" "+srv.Name+" · "+state,
		"پروژه: "+projectName(accID),
		fmt.Sprintf("نوع: %s · %d vCPU · %g GB", strings.ToUpper(item.Type.Name), item.Type.Cores, item.Type.MemoryGB),
		"مکان: "+item.Location.City)
	if item.IPv4 != "" {
		lines = append(lines, "IPv4: "+item.IPv4)
	}
	if item.Traffic.IncludedBytes > 0 {
		lines = append(lines, fmt.Sprintf("ترافیک خروجی: %.1f از %.0f TB", tb(item.Traffic.OutBytes), tb(item.Traffic.IncludedBytes)))
	}
	if !item.PriceUnknown && item.Price > 0 {
		lines = append(lines, fmt.Sprintf("هزینه: %.2f %s در ماه", item.Price, currencyOr(idx, "EUR")))
	}
	lines = append(lines, "", "🕒 "+time.Now().UTC().Format("15:04:05")+" UTC")

	act := func(name string) button {
		return button{botActions[name].label, fmt.Sprintf("a:%s:%d:%s", accID, id, name)}
	}
	s := screen{text: strings.Join(lines, "\n")}
	if srv.Status == "off" {
		s.keys = append(s.keys, []button{act("poweron"), act("create_image")})
	} else {
		s.keys = append(s.keys, []button{act("reboot"), act("shutdown")}, []button{act("poweroff"), act("create_image")})
	}
	s.keys = append(s.keys, []button{{"⬅️ سرورها", "s:" + accID}, {"🔃 به‌روزرسانی", fmt.Sprintf("v:%s:%d", accID, id)}})
	return s
}

func askScreen(ctx context.Context, project string, id int64, action string, now time.Time) screen {
	accID, c, err := clientFor(project)
	if err != nil {
		return errorScreen(err, "p")
	}
	srv, err := c.Server(ctx, id)
	if err != nil {
		return errorScreen(err, "s:"+accID)
	}
	return screen{
		"❓ " + fmt.Sprintf(botActions[action].ask, srv.Name) + "\nپروژه: " + projectName(accID),
		[][]button{{
			{"✅ بله", fmt.Sprintf("y:%s:%d:%s:%d", accID, id, action, now.Unix())},
			{"✖️ نه", fmt.Sprintf("v:%s:%d", accID, id)},
		}},
	}
}

func tb(bytes uint64) float64 { return float64(bytes) / (1 << 40) }
