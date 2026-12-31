package services

import (
	"cmp"
	"context"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"

	"hector/backend/accounts"
	"hector/backend/hetzner"
	"hector/backend/types"
)

// What the bots show; botrender.go turns it into messages.

var decimalPoint = regexp.MustCompile(`(\d)\.(\d)`)

var faDigits = strings.NewReplacer("0", "۰", "1", "۱", "2", "۲", "3", "۳", "4", "۴", "5", "۵", "6", "۶", "7", "۷", "8", "۸", "9", "۹")

// num writes numbers the Persian way; names and addresses stay out of it.
func num(format string, args ...any) string {
	return faDigits.Replace(decimalPoint.ReplaceAllString(fmt.Sprintf(format, args...), "$1٫$2"))
}

var months = []string{"ژانویه", "فوریه", "مارس", "آوریل", "مه", "ژوئن", "ژوئیه", "اوت", "سپتامبر", "اکتبر", "نوامبر", "دسامبر"}

func day(t time.Time) string { return num("%d ", t.Day()) + months[t.Month()-1] }

func bar(percent float64) string {
	n := min(8, max(0, int(percent/12.5+0.5)))
	if n == 0 && percent > 0 {
		n = 1
	}
	return strings.Repeat("▰", n) + strings.Repeat("▱", 8-n)
}

func money(v float64, currency string) string {
	names := map[string]string{"EUR": "یورو", "USD": "دلار"}
	return num("%.2f", v) + " " + cmp.Or(names[currency], currency)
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
	return screen{doc: []string{"⚠️ " + bold("انجام نشد") + "\n" + err.Error()}, keys: [][]button{{btn("بازگشت", back), btn("خانه", "h")}}}
}

// ---- servers of one project or of all ------------------------------------

type botServer struct {
	project accounts.Account
	types.FleetItem
	currency string
}

func visible(who Identity) []accounts.Account {
	return slices.DeleteFunc(accountStore.List(), func(a accounts.Account) bool { return !who.CanSee(a.ID) })
}

// known lists the servers of every project as they were when it was last
// opened. notes tell how old that is.
func known(who Identity) (list []botServer, notes []string) {
	for _, acc := range visible(who) {
		fleet := LastFleet(acc.ID)
		if fleet == nil {
			notes = append(notes, "🕓 "+bold(acc.Name)+" هنوز باز نشده است")
			continue
		}
		notes = append(notes, "🕓 "+bold(acc.Name)+"، "+ago(time.Since(fleet.FetchedAt)))
		list = append(list, serversOf(acc, fleet)...)
	}
	return offFirst(list), notes
}

func serversOf(acc accounts.Account, fleet *types.Fleet) (list []botServer) {
	for _, s := range fleet.Servers {
		list = append(list, botServer{acc, s, fleet.Currency})
	}
	return list
}

// offFirst: what is off is what people look for.
func offFirst(list []botServer) []botServer {
	slices.SortFunc(list, func(a, b botServer) int {
		on := func(s botServer) int {
			if s.Status == "running" {
				return 1
			}
			return 0
		}
		return cmp.Or(cmp.Compare(on(a), on(b)), cmp.Compare(a.Name, b.Name), cmp.Compare(a.ID, b.ID))
	})
	return list
}

// openFleet asks Hetzner for the servers of one project, without their CPU use.
func openFleet(ctx context.Context, project string) (*types.Fleet, error) {
	accID, c, err := clientFor(project)
	if err != nil {
		return nil, err
	}
	servers, err := c.Servers(ctx)
	if err != nil {
		return nil, err
	}
	idx, _ := prices(ctx, accID, c)
	fleet := newFleet(servers, idx, nil, nil)
	rememberFleet(accID, fleet)
	return fleet, nil
}

func countLine(list []botServer) string {
	on := 0
	for _, s := range list {
		if s.Status == "running" {
			on++
		}
	}
	switch {
	case len(list) == 0:
		return "هنوز سروری نیست."
	case on == len(list) && on == 1:
		return "تنها سرور اینجا روشن است."
	case on == len(list):
		return num("هر %d سرور روشن‌اند.", on)
	}
	return bold(num("%d سرور خاموش", len(list)-on)) + num(" و %d سرور روشن", on)
}

// homeScreen shows projects as they were when last opened: asking Hetzner here would
// use the proxy of every project.
func homeScreen(who Identity) screen {
	projects := visible(who)
	if len(projects) == 0 {
		return screen{doc: []string{bold("ControlH"), "هنوز پروژه‌ای برای شما نیست. پروژه‌ها در پنل ساخته و به ادمین‌ها داده می‌شوند."}}
	}
	now := time.Now()
	doc := []string{bold("پروژه‌ها")}
	if acc, ok := nextInvoice(projects, now); ok {
		doc = append(doc, quote("🧾 فاکتور "+bold(acc.Name)+"\n"+invoiceState(acc, now)))
	}
	var buttons []button
	var known []string
	for _, acc := range projects[:min(len(projects), maxButtons)] {
		buttons = append(buttons, btn(acc.Name, "s:"+acc.ID))
		fleet := LastFleet(acc.ID)
		if fleet == nil {
			continue
		}
		line := bold(acc.Name) + num("  %d سرور", len(fleet.Servers))
		off := 0
		for _, s := range fleet.Servers {
			if s.Status == "off" {
				off++
			}
		}
		if off > 0 {
			line += num("، %d خاموش", off)
		}
		line += "\n"
		if fleet.Summary.Monthly > 0 {
			line += money(fleet.Summary.Monthly, fleet.Currency) + " در ماه، "
		}
		known = append(known, line+ago(time.Since(fleet.FetchedAt)))
	}
	if len(known) > 0 {
		doc = append(doc, quote(strings.Join(known, "\n\n")))
	}
	return screen{
		doc:  append(doc, "یک پروژه را انتخاب کنید، یا اسم یا IP سرور را بفرستید تا پیدایش کنم."),
		keys: append(grid(buttons, 2), []button{btn("همه‌ی سرورها", "s:*")}),
	}
}

func serversScreen(ctx context.Context, who Identity, project string, page int) screen {
	var list []botServer
	var notes []string
	title := "همه‌ی سرورها"
	if project == "*" {
		list, notes = known(who)
	} else {
		fleet, err := openFleet(ctx, project)
		if err != nil {
			return errorScreen(err, "h")
		}
		acc, _ := accountStore.Get(project)
		list, title = offFirst(serversOf(acc, fleet)), acc.Name
	}
	about, total := countLine(list), 0.0
	for _, s := range list {
		if !s.PriceUnknown {
			total += s.Price
		}
	}
	if total > 0 {
		about += "\n" + money(total, list[0].currency) + " در ماه"
	}
	doc := []string{bold(title) + "\n" + about}
	if len(notes) > 0 {
		doc = append(doc, strings.Join(notes, "\n"))
	}
	if acc, ok := accountStore.Get(project); ok && acc.InvoiceDay > 0 {
		doc = append(doc, "🧾 فاکتور: "+invoiceState(acc, time.Now()))
	}
	return listScreen(doc, list, project == "*", page, "s:"+project)
}

const (
	perPage = 12
	// shortcut: the home screen shows this many projects, add pages when someone has more
	maxButtons = 60
)

// listScreen is one page of servers; more pages open with here + ":PAGE".
func listScreen(doc []string, list []botServer, withProject bool, page int, here string) screen {
	pages := max(1, (len(list)+perPage-1)/perPage)
	page = min(max(page, 0), pages-1)
	var buttons []button
	var lines []string
	for _, s := range list[page*perPage : min(len(list), (page+1)*perPage)] {
		label := statusMark(s.Status) + " " + s.Name
		if withProject {
			label += "، " + s.project.Name
		}
		lines = append(lines, statusMark(s.Status)+" "+bold(s.Name)+"  "+code(cmp.Or(s.IPv4, s.IPv6, "—")))
		buttons = append(buttons, btn(label, fmt.Sprintf("v:%s:%d", s.project.ID, s.ID)))
	}
	columns := 2
	if withProject {
		columns = 1
	}
	keys := grid(buttons, columns)
	if len(lines) > 0 {
		doc = append(doc, quote(strings.Join(lines, "\n")))
	}
	if pages > 1 {
		doc = append(doc, num("صفحه‌ی %d از %d", page+1, pages))
		var turn []button
		if page > 0 {
			turn = append(turn, btn("‹ قبلی", fmt.Sprintf("%s:%d", here, page-1)))
		}
		if page < pages-1 {
			turn = append(turn, btn("بعدی ›", fmt.Sprintf("%s:%d", here, page+1)))
		}
		keys = append(keys, turn)
	}
	return screen{doc: doc, keys: append(keys, []button{btn("خانه", "h"), btn("به‌روزرسانی", fmt.Sprintf("%s:%d", here, page))})}
}

// searchScreen answers a typed name or address.
func searchScreen(ctx context.Context, who Identity, query string) screen {
	query = strings.ToLower(strings.TrimSpace(query))
	list, notes := known(who)
	list = slices.DeleteFunc(list, func(s botServer) bool {
		return !strings.Contains(strings.ToLower(s.Name), query) && !strings.Contains(s.IPv4, query) && !strings.Contains(s.IPv6, query)
	})
	switch {
	case len(list) == 1:
		return serverScreen(ctx, list[0].project.ID, list[0].ID, "")
	case len(list) == 0:
		return screen{doc: []string{strings.Join(append([]string{"سروری با «" + query + "» پیدا نشد."}, notes...), "\n")}, keys: [][]button{{btn("همه‌ی سرورها", "s:*"), btn("خانه", "h")}}}
	}
	doc := []string{bold(num("%d نتیجه", len(list)) + " برای «" + query + "»")}
	if len(notes) > 0 {
		doc = append(doc, strings.Join(notes, "\n"))
	}
	if len(list) > perPage { // a query does not fit in a button, so there are no pages
		doc = append(doc, num("%d مورد اول را می‌بینید. برای بقیه دقیق‌تر بنویسید.", perPage))
		list = list[:perPage]
	}
	s := listScreen(doc, list, true, 0, "")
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
	rememberServer(accID, id, &item)

	about := statusName(srv.Status)
	if item.Location.City != "" {
		about += "، " + item.Location.City + flag(item.Location.Country)
	}
	if item.IPv4 != "" {
		about += "\n" + code(item.IPv4)
	}
	doc := []string{statusMark(srv.Status) + " " + bold(srv.Name) + "\n" + about}
	if note != "" {
		doc = append(doc, note)
	}
	if item.Locked {
		doc = append(doc, "⏳ هتزنر همین حالا دارد کاری روی این سرور انجام می‌دهد.")
	}
	if item.IPBlocked {
		doc = append(doc, "⛔️ هتزنر IP این سرور را بسته است. ایمیل‌های هتزنر را ببینید.")
	}
	var use []string
	if item.CPU != nil {
		use = append(use, bold("پردازنده")+num("  %.0f٪\n", item.CPU.Now)+bar(item.CPU.Now))
	}
	if t := item.Traffic; t.IncludedBytes > 0 {
		line := bold("ترافیک ماه") + num("  %.1f از %.0f ترابایت\n", tb(t.OutBytes), tb(t.IncludedBytes)) + bar(float64(t.OutBytes)/float64(t.IncludedBytes)*100)
		if t.OutBytes > t.IncludedBytes {
			line += num("\n⚠️ %.1f ترابایت بیشتر از سهم ماه", tb(t.OutBytes-t.IncludedBytes))
		}
		use = append(use, line)
	}
	if len(use) > 0 {
		doc = append(doc, quote(strings.Join(use, "\n\n")))
	}
	specs := []string{bold(strings.ToUpper(item.Type.Name)) + num("  %d هسته، %g گیگ رم، %d گیگ دیسک", item.Type.Cores, item.Type.MemoryGB, srv.PrimaryDiskSize)}
	if !item.PriceUnknown && item.Price > 0 {
		specs = append(specs, money(item.Price, currencyOr(idx, "EUR"))+" در ماه")
	}
	if item.Image != "" {
		specs = append(specs, "سیستم‌عامل: "+item.Image)
	}
	if !item.Created.IsZero() {
		specs = append(specs, "ساخته شده: "+day(item.Created)+num(" %d", item.Created.Year()))
	}
	if item.IPv6 != "" {
		specs = append(specs, "IPv6: "+code(item.IPv6))
	}
	doc = append(doc, fold(strings.Join(specs, "\n")))

	act := func(name string) button { return actionButton(accID, id, name) }
	power := []button{act("reboot"), act("shutdown")}
	if srv.Status == "off" {
		power = []button{act("poweron")}
	}
	keys := [][]button{power, {btn("📊 مصرف", fmt.Sprintf("u:%s:%d", accID, id)), act("create_image")}}
	manage := []button{btn("⚙️ مدیریت", fmt.Sprintf("m:%s:%d", accID, id))}
	if ip := cmp.Or(item.IPv4, item.IPv6); ip != "" {
		manage = append(manage, button{Text: "📋 کپی IP", Copy: &copyText{ip}})
	}
	return screen{doc: doc, keys: append(keys, manage, []button{btn("بازگشت به "+projectName(accID), "s:"+accID), btn("به‌روزرسانی", fmt.Sprintf("v:%s:%d", accID, id))})}
}

func askScreen(ctx context.Context, project string, id int64, name, arg string, now time.Time) screen {
	accID, c, err := clientFor(project)
	if err != nil {
		return errorScreen(err, "h")
	}
	srv, err := c.Server(ctx, id)
	if err != nil {
		return errorScreen(err, "s:"+accID)
	}
	a := botActions[name]
	about := "پروژه: " + projectName(accID)
	if ip4, ip6 := addresses(*srv); ip4+ip6 != "" {
		about += "\n" + code(cmp.Or(ip4, ip6))
	}
	title, yes := a.title+" «"+srv.Name+"»؟", fmt.Sprintf("y:%s:%d:%s:%d", accID, id, name, now.Unix())
	if arg != "" {
		title, yes = a.title+" «"+srv.Name+"» به "+strings.ToUpper(arg)+"؟", yes+":"+arg
	}
	style := "danger"
	if name == "create_image" || strings.HasSuffix(name, "_on") {
		style = "success"
	}
	return screen{
		doc: []string{bold(title), a.warn, about},
		keys: [][]button{{
			{Text: "بله، انجام بده", Data: yes, Style: style},
			btn("انصراف", fmt.Sprintf("v:%s:%d", accID, id)),
		}},
	}
}

func progressScreen(f *follow, percent int) screen {
	return screen{
		doc:    []string{bold("⏳ " + f.server), botActions[f.name].doing + "…\n" + bar(float64(percent)) + num(" %d٪", percent)},
		keys:   [][]button{{btn("بازگشت به "+projectName(f.project), "s:"+f.project)}},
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
	doc := []string{bold("فاکتورهای هتزنر")}
	if note != "" {
		doc = append(doc, note)
	}
	var keys [][]button
	for i, a := range list {
		if i == maxButtons {
			break
		}
		due, days, unpaid := unpaidDays(a, now)
		if unpaid {
			keys = append(keys, []button{{Text: "✅ " + a.Name + " پرداخت شد", Data: "i:" + a.ID + ":" + due.Format(time.DateOnly), Style: "success"}})
			state := num("🔸 %d روز گذشته، پرداخت نشده", days)
			if days == 0 {
				state = "🔸 امروز"
			}
			doc = append(doc, bold(a.Name)+"، "+day(due)+"\n"+state)
			continue
		}
		left := daysToInvoice(a.InvoiceDay, now)
		doc = append(doc, bold(a.Name)+"، "+day(now.AddDate(0, 0, left))+"\n"+inDays(left))
	}
	if len(list) == 0 {
		doc = append(doc, "برای هیچ پروژه‌ای تاریخ فاکتور تنظیم نشده. در پنل، Edit پروژه را بزنید و تاریخ را انتخاب کنید.")
	}
	return screen{doc: doc, keys: append(keys, []button{btn("خانه", "h")})}
}
