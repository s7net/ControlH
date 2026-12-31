package services

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"hector/backend/hetzner"
	"hector/backend/types"
)

// The bots' second level for one server: everything under "مدیریت", what it
// used lately, and the questions people answer by typing.

type botAction struct {
	// api is Hetzner's name of the action, when it is not the key
	label, title, doing, done, api string
	// warn is what the question adds; "" = done without asking
	warn, style string
	// typed: a button is not enough, the server's name has to be typed
	typed bool
}

// Keys are short: with the project and server they must fit in 64 bytes.
var botActions = map[string]botAction{
	"poweron":      {label: "▶️ روشن کردن", title: "روشن کردن", doing: "در حال روشن کردن", done: "روشن شد", style: "success"},
	"reboot":       {label: "🔄 ریبوت", title: "ریبوت", doing: "در حال ریبوت", done: "ریبوت شد", warn: "سرور چند لحظه از دسترس خارج می‌شود."},
	"shutdown":     {label: "⏹ خاموش کردن", title: "خاموش کردن", doing: "در حال خاموش کردن", done: "خاموش شد", warn: "سرویس‌های روی آن از دسترس خارج می‌شوند."},
	"create_image": {label: "📸 اسنپ‌شات", title: "گرفتن اسنپ‌شات", doing: "در حال گرفتن اسنپ‌شات", done: "اسنپ‌شات گرفته شد", warn: "فضای اسنپ‌شات در هتزنر هزینه دارد."},
	"poweroff":     {label: "قطع برق", title: "قطع برق", doing: "در حال قطع برق", done: "برقش قطع شد", warn: "مثل کشیدن دوشاخه است و داده‌ی ذخیره‌نشده از بین می‌رود."},
	"reset":        {label: "ریست سخت", title: "ریست سخت", doing: "در حال ریست", done: "ریست شد", warn: "برق یک لحظه قطع و وصل می‌شود و داده‌ی ذخیره‌نشده از بین می‌رود. وقتی به کار می‌آید که سرور به ریبوت جواب نمی‌دهد."},
	"backup_on":    {label: "روشن کردن بکاپ", title: "روشن کردن بکاپ روزانه", doing: "در حال روشن کردن بکاپ", done: "بکاپ روزانه روشن شد", api: "enable_backup", warn: "هتزنر هر روز یک بکاپ می‌گیرد و ۷ تای آخر را نگه می‌دارد. هزینه‌اش درصدی از قیمت سرور است."},
	"backup_off":   {label: "خاموش کردن بکاپ", title: "خاموش کردن بکاپ", doing: "در حال خاموش کردن بکاپ", done: "بکاپ خاموش شد", api: "disable_backup", warn: "همه‌ی بکاپ‌های فعلی این سرور پاک می‌شوند و برنمی‌گردند."},
	"rescue_on":    {label: "روشن کردن حالت نجات", title: "روشن کردن حالت نجات", doing: "در حال روشن کردن حالت نجات", done: "حالت نجات روشن شد. برای ورود به آن سرور را ریبوت کنید.", api: "enable_rescue", warn: "بعد از ریبوت بعدی، به جای سیستم‌عامل خودتان یک لینوکس نجات بالا می‌آید. رمز آن در همین گفتگو فرستاده می‌شود."},
	"rescue_off":   {label: "خاموش کردن حالت نجات", title: "خاموش کردن حالت نجات", doing: "در حال خاموش کردن حالت نجات", done: "حالت نجات خاموش شد", api: "disable_rescue", warn: "ریبوت بعدی سیستم‌عامل خودتان را بالا می‌آورد."},
	"lock_on":      {label: "روشن کردن قفل حذف", title: "روشن کردن قفل حذف", doing: "در حال قفل کردن", done: "قفل شد. تا قفل روشن است کسی نمی‌تواند سرور را حذف یا از نو نصب کند.", api: "change_protection"},
	"lock_off":     {label: "برداشتن قفل حذف", title: "برداشتن قفل حذف", doing: "در حال برداشتن قفل", done: "قفل برداشته شد", api: "change_protection", warn: "بعد از آن می‌شود سرور را حذف یا از نو نصب کرد."},
	"password":     {label: "رمز root تازه", title: "ساختن رمز root تازه", doing: "در حال ساختن رمز", done: "رمز root عوض شد", api: "reset_password", warn: "رمز فعلی از کار می‌افتد و رمز تازه در همین گفتگو فرستاده می‌شود. سرور باید روشن باشد و qemu-guest-agent داشته باشد."},
	"rescale":      {title: "تغییر اندازه‌ی", doing: "در حال تغییر اندازه", done: "اندازه‌ی سرور عوض شد", warn: "سرور برای این کار خاموش می‌شود. دیسک همان اندازه می‌ماند تا بعداً بشود به اندازه‌ی کوچک‌تر برگشت."},
	"rebuild":      {title: "نصب دوباره", doing: "در حال نصب دوباره", done: "نصب دوباره تمام شد", typed: true},
	"delete":       {title: "حذف", doing: "در حال حذف", done: "حذف شد", typed: true},
}

func actionButton(project string, id int64, name string) button {
	a := botActions[name]
	return button{Text: a.label, Data: fmt.Sprintf("a:%s:%d:%s", project, id, name), Style: a.style}
}

func onOff(on bool) string {
	if on {
		return bold("روشن")
	}
	return "خاموش"
}

func manageScreen(ctx context.Context, project string, id int64) screen {
	accID, c, err := clientFor(project)
	if err != nil {
		return errorScreen(err, "h")
	}
	srv, err := c.Server(ctx, id)
	if err != nil {
		return errorScreen(err, "s:"+accID)
	}
	backups := srv.BackupWindow != nil && *srv.BackupWindow != ""
	locked := srv.Protection.Delete && srv.Protection.Rebuild
	lines := []string{
		"بکاپ روزانه: " + onOff(backups),
		"حالت نجات: " + onOff(srv.RescueEnabled),
		"قفل حذف: " + onOff(locked),
	}
	if ip := srv.PublicNet.IPv4; ip != nil && ip.DNSPtr != nil && *ip.DNSPtr != "" {
		lines = append(lines, "Reverse DNS:\n"+code(*ip.DNSPtr))
	}

	act := func(name string) button { return actionButton(accID, id, name) }
	toggle := func(on bool, name string) button {
		if on {
			return act(name + "_off")
		}
		return act(name + "_on")
	}
	open := func(label, what string) button { return btn(label, fmt.Sprintf("w:%s:%d:%s", accID, id, what)) }
	keys := [][]button{
		{toggle(backups, "backup"), toggle(locked, "lock")},
		{toggle(srv.RescueEnabled, "rescue"), act("password")},
		{open("تغییر اسم", "rename"), open("تغییر اندازه", "rescale")},
	}
	if srv.Status != "off" {
		keys = append(keys, []button{act("reset"), act("poweroff")})
	}
	remove := open("حذف سرور", "delete")
	remove.Style = "danger"
	rebuild := open("نصب دوباره یا بازگردانی", "rebuild")
	if srv.PublicNet.IPv4 != nil {
		keys = append(keys, []button{open("Reverse DNS", "rdns"), rebuild})
	} else {
		keys = append(keys, []button{rebuild})
	}
	return screen{
		doc:  []block{head("⚙️ مدیریت " + srv.Name), para(strings.Join(lines, "\n"))},
		keys: append(keys, []button{remove}, []button{backTo(srv.Name, accID, id)}),
	}
}

func backTo(name, project string, id int64) button {
	return btn("بازگشت به "+name, fmt.Sprintf("v:%s:%d", project, id))
}

// ---- what it used ----------------------------------------------------------

var usageRanges = []struct{ key, label string }{{"1H", "۱ ساعت"}, {"24H", "۲۴ ساعت"}, {"7D", "۷ روز"}, {"30D", "۳۰ روز"}}

// spark draws a series in one line, oldest on the left as in the panel.
func spark(values []float64, top float64) string {
	const width = 20
	var b strings.Builder
	for i := range min(width, len(values)) {
		n := min(width, len(values))
		part := values[i*len(values)/n : (i+1)*len(values)/n]
		level := 0
		if top > 0 {
			level = min(7, max(0, int(slices.Max(part)/top*7+0.5)))
		}
		b.WriteRune([]rune("▁▂▃▄▅▆▇█")[level])
	}
	return "\u2066" + b.String() + "\u2069" // stays left to right inside Persian
}

func usageScreen(ctx context.Context, project string, id int64, period string) screen {
	accID, c, err := clientFor(project)
	if err != nil {
		return errorScreen(err, "h")
	}
	here := fmt.Sprintf("v:%s:%d", accID, id)
	srv, err := c.Server(ctx, id)
	if err != nil {
		return errorScreen(err, here)
	}
	m, err := ServerMetrics(ctx, accID, id, period)
	if err != nil {
		return errorScreen(err, here)
	}
	doc := []block{head("📊 مصرف " + srv.Name)}
	if len(m.CPU.Series) == 0 {
		doc = append(doc, para("هتزنر برای این مدت آماری ندارد."))
	} else {
		doc = append(doc, para("پردازنده\n"+spark(m.CPU.Series, 100)+num("\nمیانگین %.0f٪، بیشترین %.0f٪", m.CPU.Avg, m.CPU.Peak)))
	}
	for _, line := range []struct {
		name   string
		values []float64
	}{{"شبکه، خروجی", m.Net.Out}, {"شبکه، ورودی", m.Net.In}} {
		if len(line.values) > 0 {
			top := slices.Max(line.values)
			doc = append(doc, para(line.name+"\n"+spark(line.values, top)+num("\nمیانگین %.1f، بیشترین %.1f مگابیت در ثانیه", avg(line.values), top)))
		}
	}
	var ranges []button
	for _, r := range usageRanges {
		label := r.label
		if r.key == m.Range {
			label = "• " + label
		}
		ranges = append(ranges, btn(label, fmt.Sprintf("u:%s:%d:%s", accID, id, r.key)))
	}
	return screen{doc: doc, keys: [][]button{ranges, {btn("کارهای اخیر", fmt.Sprintf("l:%s:%d", accID, id)), backTo(srv.Name, accID, id)}}}
}

var commandNames = map[string]string{
	"create_server": "ساخت سرور", "start_server": "روشن کردن", "stop_server": "قطع برق", "shutdown_server": "خاموش کردن",
	"reboot_server": "ریبوت", "reset_server": "ریست سخت", "create_image": "اسنپ‌شات", "rebuild_server": "نصب دوباره",
	"enable_backup": "روشن کردن بکاپ", "disable_backup": "خاموش کردن بکاپ", "enable_rescue": "روشن کردن حالت نجات",
	"disable_rescue": "خاموش کردن حالت نجات", "reset_password": "رمز root تازه", "change_server_type": "تغییر اندازه",
	"change_dns_ptr": "تغییر Reverse DNS", "change_protection": "تغییر قفل حذف", "attach_iso": "وصل کردن ISO", "detach_iso": "جدا کردن ISO",
}

func ago(d time.Duration) string {
	switch {
	case d < time.Minute:
		return "همین الان"
	case d < time.Hour:
		return num("%d دقیقه پیش", int(d.Minutes()))
	case d < 24*time.Hour:
		return num("%d ساعت پیش", int(d.Hours()))
	}
	return num("%d روز پیش", int(d.Hours()/24))
}

func historyScreen(ctx context.Context, project string, id int64) screen {
	accID, c, err := clientFor(project)
	if err != nil {
		return errorScreen(err, "h")
	}
	here := fmt.Sprintf("v:%s:%d", accID, id)
	srv, err := c.Server(ctx, id)
	if err != nil {
		return errorScreen(err, here)
	}
	actions, _, err := c.ServerActions(ctx, id, 10)
	if err != nil {
		return errorScreen(err, here)
	}
	var lines []string
	for _, a := range actions {
		mark := map[string]string{"success": "✅", "error": "⚠️"}[a.Status]
		lines = append(lines, cmp.Or(mark, "⏳")+" "+cmp.Or(commandNames[a.Command], a.Command)+"، "+ago(time.Since(a.Started)))
	}
	if len(lines) == 0 {
		lines = []string{"هنوز کاری ثبت نشده است."}
	}
	return screen{
		doc:  []block{head("کارهای اخیر " + srv.Name), para(strings.Join(lines, "\n"))},
		keys: [][]button{{backTo(srv.Name, accID, id)}},
	}
}

// ---- choices and typed answers ---------------------------------------------

// waiting is a question whose answer is the person's next message.
type waiting struct {
	project, what, arg, name string
	id                       int64
	until                    time.Time
}

// waits holds one question per chat. Guarded by botsMu.
var waits = map[string]waiting{}

// swapWait replaces the open question of a chat and returns the one before.
func swapWait(kind string, chat int64, next *waiting) (before waiting, ok bool) {
	botsMu.Lock()
	defer botsMu.Unlock()
	key := fmt.Sprint(kind, chat)
	before, ok = waits[key]
	delete(waits, key)
	if next != nil {
		waits[key] = *next
	}
	return before, ok && time.Now().Before(before.until)
}

// wantScreen opens a choice or asks for text: w:PROJECT:ID:WHAT[:ARG].
func wantScreen(ctx context.Context, project string, id int64, what, arg string, now time.Time) screen {
	accID, c, err := clientFor(project)
	if err != nil {
		return errorScreen(err, "h")
	}
	manage := fmt.Sprintf("m:%s:%d", accID, id)
	srv, err := c.Server(ctx, id)
	if err != nil {
		return errorScreen(err, "s:"+accID)
	}
	cancel := []button{btn("انصراف", manage)}
	ask := func(title, text string) screen {
		return screen{
			doc:  []block{head(title), para(text)},
			keys: [][]button{cancel},
			ask:  &waiting{accID, what, arg, srv.Name, id, now.Add(confirmTTL)},
		}
	}
	switch what {
	case "rename":
		return ask("اسم تازه‌ی "+srv.Name, "اسم تازه را بنویسید و بفرستید. فقط حروف انگلیسی، عدد، نقطه و خط تیره.")
	case "rdns":
		if srv.PublicNet.IPv4 == nil {
			break
		}
		now := "هنوز تنظیم نشده"
		if ptr := srv.PublicNet.IPv4.DNSPtr; ptr != nil {
			now = code(*ptr)
		}
		return ask("Reverse DNS", code(srv.PublicNet.IPv4.IP)+"\nالان: "+now+"\n\nدامنه را بنویسید و بفرستید. برای برگشتن به حالت اولیه یک خط تیره (-) بفرستید.")
	case "rescale":
		return rescaleScreen(ctx, accID, *srv, cancel)
	case "rebuild", "delete":
		if what == "rebuild" && arg == "" {
			return imagesScreen(ctx, accID, c, *srv, cancel)
		}
		if srv.Protection.Delete && what == "delete" || srv.Protection.Rebuild && what == "rebuild" {
			return screen{
				doc:  []block{head("🔒 " + srv.Name + " قفل است"), para("تا قفل حذف روشن است، سرور را نمی‌شود حذف یا از نو نصب کرد.")},
				keys: [][]button{{actionButton(accID, id, "lock_off")}, cancel},
			}
		}
		lost := "سرور و همه‌ی داده‌های روی دیسکش برای همیشه پاک می‌شوند."
		if what == "rebuild" {
			lost = "همه‌ی داده‌های روی دیسک پاک می‌شود و سیستم انتخاب‌شده جایش را می‌گیرد. اگر رمز root تازه‌ای ساخته شود، همین‌جا می‌آید."
		}
		return ask("⚠️ "+botActions[what].title+" «"+srv.Name+"»", lost+"\n\nاگر مطمئنید، اسم سرور را دقیقاً بنویسید و بفرستید:\n"+code(srv.Name))
	}
	return manageScreen(ctx, accID, id)
}

func rescaleScreen(ctx context.Context, project string, srv hetzner.Server, cancel []button) screen {
	cat, err := Catalog(ctx, project)
	if err != nil {
		return errorScreen(err, cancel[0].Data)
	}
	loc := locCode(serverLocation(srv).Name)
	fits := slices.DeleteFunc(slices.Clone(cat.ServerTypes), func(t types.CatalogServerType) bool {
		return t.Deprecated || t.Name == srv.ServerType.Name || t.Arch != srv.ServerType.Architecture ||
			t.DiskGB < srv.PrimaryDiskSize || !t.Prices[loc].Available
	})
	slices.SortFunc(fits, func(a, b types.CatalogServerType) int {
		return cmp.Compare(a.Prices[loc].Monthly, b.Prices[loc].Monthly)
	})
	var keys [][]button
	for _, t := range fits[:min(len(fits), maxButtons)] {
		label := strings.ToUpper(t.Name) + num("، %d هسته، %g گیگ، ", t.Cores, t.MemoryGB) + money(t.Prices[loc].Monthly, cat.Currency)
		keys = append(keys, []button{btn(label, fmt.Sprintf("a:%s:%d:rescale:%s", project, srv.ID, t.Name))})
	}
	text := "الان: " + bold(strings.ToUpper(srv.ServerType.Name)) + num("، %d هسته، %g گیگابایت رم", srv.ServerType.Cores, srv.ServerType.Memory) + "\n\nاندازه‌ی تازه را انتخاب کنید. قیمت‌ها ماهانه‌اند."
	if len(fits) == 0 {
		text = "الان اندازه‌ی دیگری که در این مکان موجود باشد و دیسک فعلی در آن جا شود، نیست."
	}
	return screen{doc: []block{head("تغییر اندازه‌ی " + srv.Name), para(text)}, keys: append(keys, cancel)}
}

func imagesScreen(ctx context.Context, project string, c *hetzner.Client, srv hetzner.Server, cancel []button) screen {
	images, err := c.Images(ctx, "")
	if err != nil {
		return errorScreen(err, cancel[0].Data)
	}
	order := map[string]int{"backup": 1, "snapshot": 2, "system": 3}
	images = slices.DeleteFunc(images, func(i hetzner.Image) bool {
		return i.Status != "available" || i.Deprecated != nil || order[i.Type] == 0 || i.Architecture != srv.ServerType.Architecture ||
			i.Type == "backup" && (i.BoundTo == nil || *i.BoundTo != srv.ID)
	})
	slices.SortStableFunc(images, func(a, b hetzner.Image) int {
		return cmp.Or(cmp.Compare(order[a.Type], order[b.Type]), cmp.Compare(a.Description, b.Description))
	})
	var keys [][]button
	for _, i := range images[:min(len(images), maxButtons)] {
		label := map[string]string{"backup": "بکاپ: ", "snapshot": "📸 "}[i.Type] + cmp.Or(i.Description, i.Name, strconv.FormatInt(i.ID, 10))
		keys = append(keys, []button{btn(label, fmt.Sprintf("w:%s:%d:rebuild:%d", project, srv.ID, i.ID))})
	}
	return screen{
		doc:  []block{head("نصب دوباره‌ی " + srv.Name), para("یک سیستم‌عامل، اسنپ‌شات یا بکاپ انتخاب کنید. قبل از شروع یک بار دیگر می‌پرسم.")},
		keys: append(keys, cancel),
	}
}

// typedScreen takes the answer to a question.
func typedScreen(ctx context.Context, who Identity, w waiting, text string, now time.Time) screen {
	if !mayPress(who, "y:"+w.project) {
		return noAccess
	}
	switch w.what {
	case "rename":
		if _, err := ServerRename(ctx, w.project, w.id, text); err != nil {
			return errorScreen(err, fmt.Sprintf("w:%s:%d:rename", w.project, w.id))
		}
		return serverScreen(ctx, w.project, w.id, "✅ اسم سرور عوض شد")
	case "rdns":
		again := fmt.Sprintf("w:%s:%d:rdns", w.project, w.id)
		_, c, err := clientFor(w.project)
		if err != nil {
			return errorScreen(err, again)
		}
		srv, err := c.Server(ctx, w.id)
		if err != nil {
			return errorScreen(err, again)
		}
		ip, _ := addresses(*srv)
		var ptr any
		if text != "-" {
			ptr = text
		}
		if _, err := ServerAction(ctx, w.project, w.id, "change_dns_ptr", map[string]any{"ip": ip, "dns_ptr": ptr}); err != nil {
			return errorScreen(err, again)
		}
		return serverScreen(ctx, w.project, w.id, "✅ Reverse DNS عوض شد")
	}
	if text != w.name {
		return screen{
			text: "اسم یکی نبود و کاری انجام نشد.",
			keys: [][]button{{btn("دوباره", strings.TrimSuffix(fmt.Sprintf("w:%s:%d:%s:%s", w.project, w.id, w.what, w.arg), ":")), backTo(w.name, w.project, w.id)}},
		}
	}
	s := doAction(ctx, w.project, w.id, w.what, w.arg, now)
	if s.follow != nil { // the end comes as a message of its own
		s.doc, s.keys = nil, nil
		s.text = "⏳ " + bold(w.name) + "\n" + botActions[w.what].doing + ". تمام که شد خبر می‌دهم."
	}
	return s
}

// passwordScreen is a message of its own, so it can be deleted.
func passwordScreen(server, password string) screen {
	return screen{
		text: "🔑 " + bold("رمز root برای "+server) + "\n\n" + code(password) + "\n\nاین رمز جای دیگری ذخیره نشده. بعد از برداشتن، پیام را پاک کنید.",
		keys: [][]button{{{Text: "📋 کپی رمز", Copy: &copyText{password}}, btn("پاک کردن پیام", "x")}},
	}
}

// followed is how far a started action is.
func followed(ctx context.Context, f *follow) (types.ActionInfo, error) {
	if f.name != "rescale" {
		return Action(ctx, f.project, f.actionID)
	}
	jobs.mu.Lock()
	defer jobs.mu.Unlock()
	job := jobs.byServer[jobKey(f.project, f.serverID)]
	if job == nil {
		return types.ActionInfo{}, ErrBadRequest
	}
	out := types.ActionInfo{Status: job.Status, ErrorMessage: job.Error}
	for _, step := range job.Steps {
		if step.Status == "skipped" {
			step.Progress = 100
		}
		out.Progress += step.Progress / len(job.Steps)
	}
	return out, nil
}
