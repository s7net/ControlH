package services

import (
	"context"
	"fmt"
	"log"
	"time"

	"hector/backend/accounts"
	"hector/backend/hetzner"
)

const watchEvery = 2 * time.Minute

// alert is one message; key and period keep it from being sent twice.
type alert struct {
	key, period, text string
	keys              [][]button
}

type seenServer struct{ name, status string }

// watchServers looks at every project while someone is linked to a bot.
func watchServers() {
	seen := map[string]map[int64]seenServer{}
	for ; ; time.Sleep(watchEvery) {
		if !anyoneLinked() {
			clear(seen) // what changes meanwhile is not news later
			continue
		}
		for _, acc := range accountStore.List() {
			alerts := invoiceAlerts(acc, time.Now())
			ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
			if _, c, err := clientFor(acc.ID); err == nil {
				if list, err := c.Servers(ctx); err == nil {
					var more []alert
					seen[acc.ID], more = serverAlerts(acc.Name, seen[acc.ID], list, time.Now())
					alerts = append(alerts, more...)
				}
			}
			for _, a := range alerts {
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
func serverAlerts(project string, before map[int64]seenServer, list []hetzner.Server, now time.Time) (map[int64]seenServer, []alert) {
	var out []alert
	say := func(format string, args ...any) {
		out = append(out, alert{text: fmt.Sprintf(format, args...) + "\nپروژه: " + project})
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
			say("🆕 سرور «%s» ساخته شد.", s.Name)
		case old.status == "running" && status == "off":
			say("🔴 سرور «%s» خاموش شد.", s.Name)
		case old.status == "off" && status == "running":
			say("🟢 سرور «%s» روشن شد.", s.Name)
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
					text:   fmt.Sprintf("📈 سرور «%s» %.0f٪ ترافیک این ماهش را مصرف کرده است (%.1f از %.0f TB).\nپروژه: %s", s.Name, used, tb(*s.OutgoingTraffic), tb(s.IncludedTraffic), project),
				})
				break
			}
		}
	}
	for id, s := range before {
		if _, ok := after[id]; !ok {
			say("🗑 سرور «%s» حذف شد.", s.name)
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
		return fmt.Sprintf("%d روز پیش، پرداخت نشده", days)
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
	return fmt.Sprintf("%d روز دیگر", n)
}

// invoiceAlerts: once in the last three days, once on the day, then every third
// day until it is marked as paid. Not at night.
func invoiceAlerts(acc accounts.Account, now time.Time) []alert {
	if acc.InvoiceDay == 0 || now.Hour() < 7 {
		return nil
	}
	left := daysToInvoice(acc.InvoiceDay, now)
	due, days, unpaid := unpaidDays(acc, now)
	paid := [][]button{{{"✅ پرداخت شد", "i:" + acc.ID + ":" + due.Format(time.DateOnly)}}}
	if unpaid && days >= 3 && left > 3 {
		return []alert{{"invoice-late:" + acc.ID, due.AddDate(0, 0, days/3*3).Format(time.DateOnly),
			fmt.Sprintf("🧾 یادآوری: فاکتور هتزنر پروژه‌ی «%s» %d روز پیش آمد و هنوز تیک پرداخت نخورده.", acc.Name, days), paid}}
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
	return []alert{{key, now.AddDate(0, 0, left).Format(time.DateOnly), fmt.Sprintf("🧾 فاکتور هتزنر پروژه‌ی «%s»: %s.", acc.Name, inDays(left)), paid}}
}

// broadcast sends to everyone linked, and remembers it once someone got it.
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
			if err := sendBot(ctx, kind, rec.Token, chat.ID, screen{a.text, a.keys}); err != nil {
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
