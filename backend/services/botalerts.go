package services

import (
	"context"
	"fmt"
	"log"
	"time"

	"hector/backend/accounts"
	"hector/backend/hetzner"
)

const (
	watchEvery = 2 * time.Minute
	// a project's own proxy is often paid by traffic
	watchProxied = 30 * time.Minute
)

// watchDue: is it time to look at the servers of a project again?
func watchDue(acc accounts.Account, last, now time.Time) bool {
	return acc.Proxy == "" || now.Sub(last) >= watchProxied
}

// alert is one message; key and period keep it from being sent twice.
type alert struct {
	key, period, text string
	keys              [][]button
	project           string // only admins who can see it get the alert
}

type seenServer struct{ name, status string }

// watchServers looks at every project while someone is linked to a bot.
func watchServers() {
	seen := map[string]map[int64]seenServer{}
	looked := map[string]time.Time{}
	for ; ; time.Sleep(watchEvery) {
		if !anyoneLinked() {
			clear(seen) // what changes meanwhile is not news later
			clear(looked)
			continue
		}
		for _, acc := range accountStore.List() {
			alerts := invoiceAlerts(acc, time.Now())
			ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
			if _, c, err := clientFor(acc.ID); err == nil && watchDue(acc, looked[acc.ID], time.Now()) {
				looked[acc.ID] = time.Now() // also when it fails: trying again uses the proxy too
				if list, err := c.Servers(ctx); err == nil {
					var more []alert
					seen[acc.ID], more = serverAlerts(acc, seen[acc.ID], list, time.Now())
					alerts = append(alerts, more...)
				}
			}
			for _, a := range alerts {
				a.project = acc.ID
				broadcast(ctx, a)
			}
			cancel()
		}
	}
}

func anyoneLinked() bool {
	botsMu.Lock()
	defer botsMu.Unlock()
	for _, rec := range botsData.Bots {
		if len(rec.Chats) > 0 {
			return true
		}
	}
	return false
}

// serverAlerts compares the servers with the last look; before is nil on the first.
func serverAlerts(project accounts.Account, before map[int64]seenServer, list []hetzner.Server, now time.Time) (map[int64]seenServer, []alert) {
	var out []alert
	open := func(id int64) button { return btn("مشاهده‌ی سرور", fmt.Sprintf("v:%s:%d", project.ID, id)) }
	say := func(mark, name, what string, keys ...button) {
		a := alert{text: mark + " " + bold(name) + " " + what + "\n" + project.Name}
		if len(keys) > 0 {
			a.keys = [][]button{keys}
		}
		out = append(out, a)
	}
	after := map[int64]seenServer{}
	for _, s := range list {
		old, known := before[s.ID]
		status := s.Status
		if status != "running" && status != "off" {
			status = old.status // on its way; wait for where it ends
		}
		after[s.ID] = seenServer{s.Name, status}
		switch {
		case before != nil && !known:
			say("🆕", s.Name, "ساخته شد", open(s.ID))
		case old.status == "running" && status == "off":
			say("🔴", s.Name, "خاموش شد",
				button{Text: "▶️ روشن کردن", Data: fmt.Sprintf("a:%s:%d:poweron", project.ID, s.ID), Style: "success"}, open(s.ID))
		case old.status == "off" && status == "running":
			say("🟢", s.Name, "روشن شد", open(s.ID))
		}
		if s.OutgoingTraffic == nil || s.IncludedTraffic == 0 {
			continue
		}
		used := float64(*s.OutgoingTraffic) / float64(s.IncludedTraffic) * 100
		for _, limit := range []int{100, 80} {
			if used >= float64(limit) {
				out = append(out, alert{
					key:    fmt.Sprintf("traffic%d:%d", limit, s.ID),
					period: now.UTC().Format("2006-01"),
					text: "📈 " + bold(s.Name) + num(" %.0f٪ ترافیک این ماه را مصرف کرده", used) + "\n" + project.Name + "\n\n" +
						bar(used) + num("  %.1f از %.0f ترابایت", tb(*s.OutgoingTraffic), tb(s.IncludedTraffic)),
					keys: [][]button{{open(s.ID)}},
				})
				break
			}
		}
	}
	for id, s := range before {
		if _, ok := after[id]; !ok {
			say("🗑", s.name, "حذف شد")
		}
	}
	return after, out
}

// daysToInvoice: 0 = today. Months without that day bill on their last one.
// The browser counts the same way (format.ts).
func daysToInvoice(day int, now time.Time) int {
	y, m, today := now.Date()
	last := func(month time.Month) int { return time.Date(y, month+1, 0, 0, 0, 0, 0, time.UTC).Day() }
	if due := min(day, last(m)); due >= today {
		return due - today
	}
	return last(m) - today + min(day, last(m+1))
}

// lastInvoice is the newest invoice day up to today; format.ts has it too.
func lastInvoice(day int, now time.Time) time.Time {
	y, m, today := now.Date()
	last := time.Date(y, m+1, 0, 0, 0, 0, 0, time.UTC).Day()
	if min(day, last) > today {
		m--
		last = time.Date(y, m+1, 0, 0, 0, 0, 0, time.UTC).Day()
	}
	return time.Date(y, m, min(day, last), 0, 0, 0, 0, time.UTC)
}

// unpaidDays: how long ago the newest invoice came, if it is not marked as paid.
func unpaidDays(acc accounts.Account, now time.Time) (due time.Time, days int, unpaid bool) {
	due = lastInvoice(acc.InvoiceDay, now)
	y, m, d := now.Date()
	days = int(time.Date(y, m, d, 0, 0, 0, 0, time.UTC).Sub(due).Hours() / 24)
	return due, days, acc.InvoiceDay > 0 && acc.InvoicePaid < due.Format(time.DateOnly)
}

func invoiceState(acc accounts.Account, now time.Time) string {
	if _, days, unpaid := unpaidDays(acc, now); unpaid && days > 0 {
		return num("%d روز پیش آمده، هنوز پرداخت نشده", days)
	}
	return inDays(daysToInvoice(acc.InvoiceDay, now))
}

func inDays(n int) string {
	switch n {
	case 0:
		return "امروز"
	case 1:
		return "فردا"
	}
	return num("%d روز دیگر", n)
}

// invoiceAlerts: once in the last three days, once on the day, then every third
// day until it is marked as paid. Not at night.
func invoiceAlerts(acc accounts.Account, now time.Time) []alert {
	if acc.InvoiceDay == 0 || now.Hour() < 7 {
		return nil
	}
	left := daysToInvoice(acc.InvoiceDay, now)
	due, days, unpaid := unpaidDays(acc, now)
	paid := [][]button{{{Text: "✅ پرداخت شد", Data: "i:" + acc.ID + ":" + due.Format(time.DateOnly), Style: "success"}}}
	if unpaid && days >= 3 && left > 3 {
		return []alert{{key: "invoice-late:" + acc.ID, period: due.AddDate(0, 0, days/3*3).Format(time.DateOnly),
			text: "🧾 " + bold(acc.Name) + num("\nفاکتور هتزنر %d روز پیش آمد و هنوز تیک پرداخت نخورده. اگر پرداخت کرده‌اید، دکمه‌ی زیر را بزنید.", days), keys: paid}}
	}
	if left > 3 || left == 0 && !unpaid {
		return nil
	}
	key := "invoice:" + acc.ID
	if left == 0 {
		key = "invoice-day:" + acc.ID
	} else {
		paid = nil // not here yet
	}
	return []alert{{key: key, period: now.AddDate(0, 0, left).Format(time.DateOnly), text: "🧾 " + bold(acc.Name) + "\nفاکتور هتزنر: " + inDays(left), keys: paid}}
}

// broadcast sends to every linked admin who can see the project, and remembers it once someone got it.
func broadcast(ctx context.Context, a alert) {
	botsMu.Lock()
	skip := a.key != "" && botsData.Sent[a.key] == a.period
	bots := botsData.Bots // replaced as a whole, never changed in place
	botsMu.Unlock()
	if skip {
		return
	}
	arrived := false
	for kind, rec := range bots {
		for _, chat := range rec.Chats {
			who, ok := chat.identity()
			if !ok || !who.CanSee(a.project) {
				continue
			}
			if err := sendBot(ctx, kind, rec.Token, chat.ID, screen{doc: []string{a.text}, keys: a.keys}.forUser(who)); err != nil {
				log.Printf("[bot] %s: alert not sent: %v", kind, err)
			} else {
				arrived = true
			}
		}
	}
	if a.key == "" || !arrived {
		return
	}
	botsMu.Lock()
	defer botsMu.Unlock()
	old := time.Now().AddDate(0, -2, 0).Format("2006-01")
	if err := changeBots(func(f *botsFile) {
		for k, period := range f.Sent {
			if period < old {
				delete(f.Sent, k)
			}
		}
		f.Sent[a.key] = a.period
	}); err != nil {
		log.Printf("[bot] %v", err)
	}
}
