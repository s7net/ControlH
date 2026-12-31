package services

import (
	"cmp"
	"context"
	"fmt"
	"html"
	"slices"
	"strings"
	"sync"
	"time"

	"hector/backend/accounts"
	"hector/backend/hetzner"
)

// What the bots show. Texts mark bold, copyable and boxed parts with control
// characters; render turns them into what each messenger understands.

func bold(s string) string { return "\x01" + s + "\x02" }
func code(s string) string { return "\x03" + s + "\x04" }
func box(s string) string  { return "\x05" + s + "\x06" }

var (
	telegramMarks = strings.NewReplacer("\x01", "<b>", "\x02", "</b>", "\x03", "<code>", "\x04", "</code>", "\x05", "<blockquote>", "\x06", "</blockquote>")
	// Bale reads every text as Markdown and has no escapes
	baleMarks = strings.NewReplacer("*", "∗", "\x01", "*", "\x02", "*", "\x03", "", "\x04", "", "\x05", "", "\x06", "")
)

func render(kind, text string) string {
	// each line reads right to left, also one that starts with a server name
	text = "\u200f" + strings.ReplaceAll(text, "\n", "\n\u200f")
	if kind == "telegram" {
		return telegramMarks.Replace(html.EscapeString(text))
	}
	return baleMarks.Replace(text)
}

type button struct {
	Text  string    `json:"text"`
	Data  string    `json:"callback_data,omitempty"` // at most 64 bytes
	Style string    `json:"style,omitempty"`         // primary, success, danger
	Copy  *copyText `json:"copy_text,omitempty"`
}

type copyText struct {
	Text string `json:"text"`
}

func btn(text, data string) button { return button{Text: text, Data: data} }

type screen struct {
	text   string
	keys   [][]button
	follow *follow // a running action whose end belongs in this message
}

func (s screen) body(kind string, chat int64) map[string]any {
	b := map[string]any{"chat_id": chat, "text": render(kind, s.text)}
	if kind == "telegram" {
		b["parse_mode"] = "HTML"
	}
	if len(s.keys) > 0 {
		b["reply_markup"] = map[string]any{"inline_keyboard": s.keys}
	}
	return b
}

// grid puts buttons side by side.
func grid(list []button, columns int) [][]button {
	var out [][]button
	for row := range slices.Chunk(list, columns) {
		out = append(out, row)
	}
	return out
}

var faDigits = strings.NewReplacer("0", "۰", "1", "۱", "2", "۲", "3", "۳", "4", "۴", "5", "۵", "6", "۶", "7", "۷", "8", "۸", "9", "۹", ".", "٫")

// num writes numbers the Persian way; names and addresses stay out of it.
func num(format string, args ...any) string { return faDigits.Replace(fmt.Sprintf(format, args...)) }

func bar(percent float64) string {
	n := min(10, max(0, int(percent/10+0.5)))
	if n == 0 && percent > 0 {
		n = 1
	}
	return strings.Repeat("▰", n) + strings.Repeat("▱", 10-n)
}

func money(v float64, currency string) string {
	if currency == "EUR" {
		currency = "€"
	}
	return num("%.2f", v) + " " + currency
}

func flag(country string) string {
	if len(country) != 2 {
		return ""
	}
	c := strings.ToUpper(country)
	return " " + string([]rune{rune(c[0]) - 'A' + 0x1F1E6, rune(c[1]) - 'A' + 0x1F1E6})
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

func statusName(status string) string {
	names := map[string]string{
		"running": "روشن", "off": "خاموش", "starting": "در حال روشن شدن", "stopping": "در حال خاموش شدن",
		"initializing": "در حال ساخت", "rebuilding": "در حال نصب دوباره", "migrating": "در حال جابه‌جایی", "deleting": "در حال حذف",
	}
	return cmp.Or(names[status], status)
}

func tb(bytes uint64) float64 { return float64(bytes) / (1 << 40) }

func projectName(id string) string {
	a, _ := accountStore.Get(id)
	return a.Name
}

func errorScreen(err error, back string) screen {
	return screen{text: "⚠️ " + bold("انجام نشد") + "\n" + err.Error(), keys: [][]button{{btn("↩ بازگشت", back), btn("خانه", "h")}}}
}

// ---- servers of one project or of all ------------------------------------

type botServer struct {
	project accounts.Account
	hetzner.Server
	price    float64
	currency string
}

func visible(who Identity) []accounts.Account {
	return slices.DeleteFunc(accountStore.List(), func(a accounts.Account) bool { return !who.CanSee(a.ID) })
}

// collect reads the servers of a project, or of every one for "*". Projects
// that did not answer are named in failed.
func collect(ctx context.Context, who Identity, project string) (list []botServer, failed []string, err error) {
	projects := visible(who)
	if project != "*" {
		acc, ok := accountStore.Get(project)
		if !ok {
			return nil, nil, accounts.ErrNotFound
		}
		projects = []accounts.Account{acc}
	}
	var mu sync.Mutex
	var wg sync.WaitGroup
	slots := make(chan struct{}, 4)
	for _, acc := range projects {
		wg.Go(func() {
			slots <- struct{}{}
			defer func() { <-slots }()
			_, c, e := clientFor(acc.ID)
			var servers []hetzner.Server
			if e == nil {
				servers, e = c.Servers(ctx)
			}
			if e != nil {
				mu.Lock()
				defer mu.Unlock()
				failed, err = append(failed, acc.Name), e
				return
			}
			idx, _ := prices(ctx, acc.ID, c)
			mu.Lock()
			defer mu.Unlock()
			for _, s := range servers {
				list = append(list, botServer{acc, s, toFleetItem(s, idx, hetzner.Action{}, nil).Price, currencyOr(idx, "EUR")})
			}
		})
	}
	wg.Wait()
	if len(failed) < len(projects) {
		err = nil
	}
	// what is off comes first: that is what people look for
	slices.SortFunc(list, func(a, b botServer) int {
		on := func(s botServer) int {
			if s.Status == "running" {
				return 1
			}
			return 0
		}
		return cmp.Or(cmp.Compare(on(a), on(b)), cmp.Compare(a.Name, b.Name), cmp.Compare(a.ID, b.ID))
	})
	slices.Sort(failed)
	return list, failed, err
}

func countLine(list []botServer) string {
	on := 0
	for _, s := range list {
		if s.Status == "running" {
			on++
		}
	}
	if len(list) == 0 {
		return "هنوز سروری نیست."
	}
	line := num("🟢 %d روشن", on)
	if on < len(list) {
		line += num(" · 🔴 %d خاموش", len(list)-on)
	}
	return line
}

func failedLine(failed []string) string {
	if len(failed) == 0 {
		return ""
	}
	return "\n⚠️ جواب نداد: " + strings.Join(failed, "، ")
}

func homeScreen(ctx context.Context, who Identity) screen {
	projects := visible(who)
	if len(projects) == 0 {
		return screen{text: bold("ControlH") + "\n\nهنوز پروژه‌ای برای شما نیست. پروژه‌ها در پنل ساخته و به ادمین‌ها داده می‌شوند."}
	}
	list, failed, _ := collect(ctx, who, "*")
	perProject := map[string]int{}
	total, currency := 0.0, "EUR"
	for _, s := range list {
		perProject[s.project.ID]++
		total += s.price
		currency = s.currency
	}
	text := bold("ControlH") + "\n\n" + countLine(list)
	if total > 0 {
		text += "\n💶 " + money(total, currency) + " در ماه"
	}
	if acc, ok := nextInvoice(projects, time.Now()); ok {
		text += "\n🧾 " + acc.Name + ": " + invoiceState(acc, time.Now())
	}
	text += failedLine(failed) + "\n\nیک پروژه را انتخاب کنید، یا اسم و IP سرور را بنویسید."

	var buttons []button
	for i, acc := range projects {
		if i == maxButtons {
			break
		}
		label := acc.Name
		if n := perProject[acc.ID]; n > 0 {
			label += num(" (%d)", n)
		}
		buttons = append(buttons, btn(label, "s:"+acc.ID))
	}
	keys := grid(buttons, 2)
	last := []button{btn("همه‌ی سرورها", "s:*"), btn("فاکتورها", "n")}
	return screen{text: text, keys: append(keys, last, []button{btn("↻ به‌روزرسانی", "h")})}
}

func serversScreen(ctx context.Context, who Identity, project string, page int) screen {
	list, failed, err := collect(ctx, who, project)
	if err != nil {
		return errorScreen(err, "h")
	}
	title := "همه‌ی سرورها"
	if project != "*" {
		title = projectName(project)
	}
	text := bold(title) + "\n\n" + countLine(list)
	if acc, ok := accountStore.Get(project); ok && acc.InvoiceDay > 0 {
		text += "\n🧾 فاکتور: " + invoiceState(acc, time.Now())
	}
	text += failedLine(failed)
	return listScreen(text, list, project == "*", page, "s:"+project)
}

const (
	perPage = 12
	// shortcut: the home screen shows this many projects, add pages when someone has more
	maxButtons = 60
)

// listScreen is one page of servers; more pages open with here + ":PAGE".
func listScreen(text string, list []botServer, withProject bool, page int, here string) screen {
	pages := max(1, (len(list)+perPage-1)/perPage)
	page = min(max(page, 0), pages-1)
	var buttons []button
	for _, s := range list[page*perPage : min(len(list), (page+1)*perPage)] {
		label := statusMark(s.Status) + " " + s.Name
		if withProject {
			label += " · " + s.project.Name
		}
		buttons = append(buttons, btn(label, fmt.Sprintf("v:%s:%d", s.project.ID, s.ID)))
	}
	columns := 2
	if withProject {
		columns = 1
	}
	keys := grid(buttons, columns)
	if pages > 1 {
		text += num("\nصفحه‌ی %d از %d", page+1, pages)
		var turn []button
		if page > 0 {
			turn = append(turn, btn("‹ قبلی", fmt.Sprintf("%s:%d", here, page-1)))
		}
		if page < pages-1 {
			turn = append(turn, btn("بعدی ›", fmt.Sprintf("%s:%d", here, page+1)))
		}
		keys = append(keys, turn)
	}
	return screen{text: text, keys: append(keys, []button{btn("خانه", "h"), btn("↻ به‌روزرسانی", fmt.Sprintf("%s:%d", here, page))})}
}

// searchScreen answers a typed name or address.
func searchScreen(ctx context.Context, who Identity, query string) screen {
	query = strings.ToLower(strings.TrimSpace(query))
	list, failed, err := collect(ctx, who, "*")
	if err != nil {
		return errorScreen(err, "h")
	}
	list = slices.DeleteFunc(list, func(s botServer) bool {
		ip4, ip6 := addresses(s.Server)
		return !strings.Contains(strings.ToLower(s.Name), query) && !strings.Contains(ip4, query) && !strings.Contains(ip6, query)
	})
	switch {
	case len(list) == 1:
		return serverScreen(ctx, list[0].project.ID, list[0].ID, "")
	case len(list) == 0:
		return screen{text: "سروری با «" + query + "» پیدا نشد." + failedLine(failed), keys: [][]button{{btn("همه‌ی سرورها", "s:*"), btn("خانه", "h")}}}
	}
	text := bold("نتیجه‌ی «"+query+"»") + "\n\n" + countLine(list) + failedLine(failed)
	if len(list) > perPage { // a query does not fit in a button, so there are no pages
		text += num("\n%d مورد اول از %d. دقیق‌تر بنویسید.", perPage, len(list))
		list = list[:perPage]
	}
	s := listScreen(text, list, true, 0, "")
	s.keys[len(s.keys)-1] = []button{btn("خانه", "h")}
	return s
}

func addresses(s hetzner.Server) (ip4, ip6 string) {
	if s.PublicNet.IPv4 != nil {
		ip4 = s.PublicNet.IPv4.IP
	}
	if s.PublicNet.IPv6 != nil {
		ip6 = s.PublicNet.IPv6.IP
	}
	return ip4, ip6
}

// ---- one server ------------------------------------------------------------

type botAction struct {
	label, title, doing, done string
	// warn is what the question adds; "" = done without asking
	warn, style string
}

var botActions = map[string]botAction{
	"poweron":      {"▶️ روشن کردن", "روشن کردن", "در حال روشن کردن", "روشن شد", "", "success"},
	"reboot":       {"🔄 ریبوت", "ریبوت", "در حال ریبوت", "ریبوت شد", "سرور چند لحظه از دسترس خارج می‌شود.", ""},
	"shutdown":     {"⏹ خاموش کردن", "خاموش کردن", "در حال خاموش کردن", "خاموش شد", "سرویس‌های روی آن از دسترس خارج می‌شوند.", ""},
	"poweroff":     {"⚡️ قطع برق", "قطع برق", "در حال قطع برق", "برقش قطع شد", "مثل کشیدن دوشاخه است و داده‌ی ذخیره‌نشده از بین می‌رود.", "danger"},
	"create_image": {"📸 اسنپ‌شات", "گرفتن اسنپ‌شات", "در حال گرفتن اسنپ‌شات", "اسنپ‌شات گرفته شد", "فضای اسنپ‌شات در هتزنر هزینه دارد.", ""},
}

func serverScreen(ctx context.Context, project string, id int64, note string) screen {
	accID, c, err := clientFor(project)
	if err != nil {
		return errorScreen(err, "h")
	}
	srv, err := c.Server(ctx, id)
	if err != nil {
		return errorScreen(err, "s:"+accID)
	}
	idx, _ := prices(ctx, accID, c)
	item := toFleetItem(*srv, idx, hetzner.Action{}, cpuForServers(ctx, c, []hetzner.Server{*srv})[id])

	text := ""
	if note != "" {
		text = note + "\n\n"
	}
	text += statusMark(srv.Status) + " " + bold(srv.Name) + " · " + statusName(srv.Status) + "\nپروژه: " + projectName(accID) + "\n\n"

	facts := []string{fmt.Sprintf("%s · %d vCPU · %g GB RAM · %d GB", strings.ToUpper(item.Type.Name), item.Type.Cores, item.Type.MemoryGB, srv.PrimaryDiskSize)}
	if item.Location.City != "" {
		facts = append(facts, item.Location.City+flag(item.Location.Country))
	}
	if item.IPv4 != "" {
		facts = append(facts, code(item.IPv4))
	} else if item.IPv6 != "" {
		facts = append(facts, code(item.IPv6))
	}
	text += box(strings.Join(facts, "\n")) + "\n"

	if item.CPU != nil {
		text += "\nپردازنده\n" + bar(item.CPU.Now) + num("  %.0f٪", item.CPU.Now)
	}
	if t := item.Traffic; t.IncludedBytes > 0 {
		text += "\nترافیک ماه\n" + bar(float64(t.OutBytes)/float64(t.IncludedBytes)*100) + num("  %.1f از %.0f ترابایت", tb(t.OutBytes), tb(t.IncludedBytes))
	}
	if !item.PriceUnknown && item.Price > 0 {
		text += "\n\n💶 " + money(item.Price, currencyOr(idx, "EUR")) + " در ماه"
	}

	act := func(name string) button {
		a := botActions[name]
		return button{Text: a.label, Data: fmt.Sprintf("a:%s:%d:%s", accID, id, name), Style: a.style}
	}
	var keys [][]button
	if srv.Status == "off" {
		keys = [][]button{{act("poweron")}, {act("create_image")}}
	} else {
		keys = [][]button{{act("reboot"), act("shutdown")}, {act("create_image"), act("poweroff")}}
	}
	if ip := cmp.Or(item.IPv4, item.IPv6); ip != "" {
		last := len(keys) - 1
		if srv.Status == "off" {
			keys[last] = append(keys[last], button{Text: "📋 کپی IP", Copy: &copyText{ip}})
		} else {
			keys = append(keys, []button{{Text: "📋 کپی IP", Copy: &copyText{ip}}})
		}
	}
	return screen{text: text, keys: append(keys, []button{btn("↩ "+projectName(accID), "s:"+accID), btn("↻ به‌روزرسانی", fmt.Sprintf("v:%s:%d", accID, id))})}
}

func askScreen(ctx context.Context, project string, id int64, name string, now time.Time) screen {
	accID, c, err := clientFor(project)
	if err != nil {
		return errorScreen(err, "h")
	}
	srv, err := c.Server(ctx, id)
	if err != nil {
		return errorScreen(err, "s:"+accID)
	}
	a := botActions[name]
	facts := "پروژه: " + projectName(accID)
	if ip4, ip6 := addresses(*srv); ip4+ip6 != "" {
		facts += "\n" + code(cmp.Or(ip4, ip6))
	}
	style := "danger"
	if name == "create_image" {
		style = "success"
	}
	return screen{
		text: bold(a.title+" «"+srv.Name+"»؟") + "\n\n" + box(facts) + "\n\n" + a.warn,
		keys: [][]button{{
			{Text: "بله، انجام بده", Data: fmt.Sprintf("y:%s:%d:%s:%d", accID, id, name, now.Unix()), Style: style},
			btn("انصراف", fmt.Sprintf("v:%s:%d", accID, id)),
		}},
	}
}

func progressScreen(f *follow, percent int) screen {
	return screen{
		text:   "⏳ " + bold(f.server) + "\n" + botActions[f.name].doing + "…\n\n" + bar(float64(percent)) + num("  %d٪", percent),
		keys:   [][]button{{btn("↩ "+projectName(f.project), "s:"+f.project)}},
		follow: f,
	}
}

// ---- invoices --------------------------------------------------------------

// nextInvoice is the one to think about first: the longest unpaid, else the nearest.
func nextInvoice(list []accounts.Account, now time.Time) (accounts.Account, bool) {
	list = slices.DeleteFunc(slices.Clone(list), func(a accounts.Account) bool { return a.InvoiceDay == 0 })
	if len(list) == 0 {
		return accounts.Account{}, false
	}
	return slices.MinFunc(list, func(a, b accounts.Account) int { return cmp.Compare(invoiceOrder(a, now), invoiceOrder(b, now)) }), true
}

// invoiceOrder: days until the invoice, negative for one that is still unpaid.
func invoiceOrder(a accounts.Account, now time.Time) int {
	if _, days, unpaid := unpaidDays(a, now); unpaid {
		return -days
	}
	return daysToInvoice(a.InvoiceDay, now)
}

func invoicesScreen(who Identity, note string) screen {
	now := time.Now()
	list := slices.DeleteFunc(visible(who), func(a accounts.Account) bool { return a.InvoiceDay == 0 })
	slices.SortStableFunc(list, func(a, b accounts.Account) int { return cmp.Compare(invoiceOrder(a, now), invoiceOrder(b, now)) })
	text := ""
	if note != "" {
		text = note + "\n\n"
	}
	text += bold("فاکتورهای هتزنر") + "\n"
	var keys [][]button
	for i, a := range list {
		if i == maxButtons {
			break
		}
		due, _, unpaid := unpaidDays(a, now)
		mark := "▫️"
		if unpaid {
			mark = "🔸"
			keys = append(keys, []button{{Text: "✅ " + a.Name + " پرداخت شد", Data: "i:" + a.ID + ":" + due.Format(time.DateOnly), Style: "success"}})
		}
		text += "\n" + mark + " " + bold(a.Name) + ": " + invoiceState(a, now)
	}
	if len(list) == 0 {
		text += "\nبرای هیچ پروژه‌ای تاریخ فاکتور تنظیم نشده. در پنل، Edit پروژه را بزنید و تاریخ را انتخاب کنید."
	}
	return screen{text: text, keys: append(keys, []button{btn("خانه", "h")})}
}
