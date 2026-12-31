package services

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"hector/backend/accounts"
	"hector/backend/hetzner"
)

const testToken = "123456:abcdefghijklmnopqrstuvwxyz"

func TestBotLinksAndManages(t *testing.T) {
	setupPeople(t)
	var mu sync.Mutex
	var said, did []string
	bot := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Text string `json:"text"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		defer mu.Unlock()
		if body.Text != "" {
			said = append(said, body.Text)
		}
		if strings.HasSuffix(r.URL.Path, "/getUpdates") {
			fmt.Fprint(w, `{"ok":true,"result":[]}`)
			return
		}
		fmt.Fprint(w, `{"ok":true,"result":{"username":"my_bot"}}`)
	}))
	defer bot.Close()
	cloud := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost:
			mu.Lock()
			did = append(did, r.URL.Path)
			mu.Unlock()
			fmt.Fprint(w, `{"action":{"id":1,"status":"running"}}`)
		case r.URL.Path == "/servers/7":
			fmt.Fprint(w, `{"server":{"id":7,"name":"web","status":"running"}}`)
		default:
			fmt.Fprint(w, `{}`)
		}
	}))
	defer cloud.Close()

	oldStore, oldAPI := accountStore, botAPI
	store, err := accounts.New("", "", cloud.URL, "token")
	if err != nil {
		t.Fatal(err)
	}
	accountStore, botAPI = store, map[string]string{"telegram": bot.URL, "bale": bot.URL}
	t.Cleanup(func() {
		_ = BotDelete("bale")
		accountStore, botAPI, botsData = oldStore, oldAPI, botsFile{}
	})
	ctx, acc := context.Background(), store.List()[0].ID

	for _, bad := range []string{"", "hello", "1:x/../y", testToken + "/x"} {
		if BotSave(ctx, "bale", bad) == nil {
			t.Errorf("token %q accepted", bad)
		}
	}
	if err := BotSave(ctx, "bale", testToken); err != nil {
		t.Fatal(err)
	}
	if info := Bots()[1]; info.Username != "my_bot" || strings.Contains(info.TokenHint, "efgh") {
		t.Fatalf("%+v", info)
	}

	send := func(user int64, chat, field, value string) {
		var u botUpdate
		msg := fmt.Sprintf(`{"message_id":1,"from":{"id":%d,"first_name":"A"},"chat":{"id":%d,"type":%q}`, user, user, chat)
		raw := msg + fmt.Sprintf(`,"text":%q}`, value)
		if field == "callback_query" {
			raw = fmt.Sprintf(`{"id":"1","from":{"id":%d},"message":%s},"data":%q}`, user, msg, value)
		}
		if err := json.Unmarshal([]byte(fmt.Sprintf(`{"update_id":1,%q:%s}`, field, raw)), &u); err != nil {
			t.Fatal(err)
		}
		handleUpdate(ctx, "bale", testToken, u)
	}
	yes := func(at time.Time) string { return fmt.Sprintf("y:%s:7:shutdown:%d", acc, at.Unix()) }

	// nobody is linked yet, and a wrong code changes nothing
	code, err := BotCode("bale")
	if err != nil {
		t.Fatal(err)
	}
	send(5, "private", "message", "/start wrong")
	send(5, "private", "callback_query", yes(time.Now()))
	send(5, "group", "message", "/start "+code)
	if linked("bale", 5) || len(did) != 0 {
		t.Fatal("a stranger got in", did)
	}
	send(5, "private", "message", "/start "+code)
	send(6, "private", "message", "/start "+code)
	if !linked("bale", 5) || linked("bale", 6) {
		t.Fatal("a code links exactly one person")
	}

	// asking does nothing, neither does an old yes; a fresh one does it once
	send(5, "private", "callback_query", "a:"+acc+":7:shutdown")
	send(5, "private", "callback_query", yes(time.Now().Add(-time.Hour)))
	send(5, "private", "callback_query", "y:"+acc+":7:rebuild:"+fmt.Sprint(time.Now().Unix()))
	if len(did) != 0 {
		t.Fatal("done without a fresh yes:", did)
	}
	send(5, "private", "callback_query", yes(time.Now()))
	if len(did) != 1 || did[0] != "/servers/7/actions/shutdown" {
		t.Fatal(did)
	}
	if n := len(fmt.Sprintf("y:%s:%d:create_image:%d", acc, int64(1e12), time.Now().Unix())); n > 64 {
		t.Fatal("button data is too long:", n)
	}

	send(5, "private", "callback_query", "i:"+acc+":2026-12-19")
	send(5, "private", "callback_query", "i:"+acc+":2026-11-19")
	if a, _ := store.Get(acc); a.InvoicePaid != "2026-12-19" {
		t.Fatal("paid up to", a.InvoicePaid)
	}

	// an alert with a key goes out once per period
	mu.Lock()
	said = nil
	mu.Unlock()
	for range 2 {
		broadcast(ctx, alert{key: "k", period: "2099-01", text: "full"})
	}
	if len(said) != 1 {
		t.Fatal(said)
	}
	if err := BotUnlink("bale", 5); err != nil || linked("bale", 5) {
		t.Fatal("still linked", err)
	}
}

func TestServerAlerts(t *testing.T) {
	now := time.Now()
	out := uint64(85)
	srv := func(id int64, status string) hetzner.Server { return hetzner.Server{ID: id, Name: fmt.Sprint("s", id), Status: status} }
	seen, got := serverAlerts("P", nil, []hetzner.Server{srv(1, "running"), srv(2, "off")}, now)
	if len(got) != 0 {
		t.Fatal("the first look is not news", got)
	}
	seen, got = serverAlerts("P", seen, []hetzner.Server{srv(1, "stopping"), srv(2, "off")}, now)
	if len(got) != 0 {
		t.Fatal(got)
	}
	busy := srv(3, "running")
	busy.IncludedTraffic, busy.OutgoingTraffic = 100, &out
	_, got = serverAlerts("P", seen, []hetzner.Server{srv(1, "off"), busy}, now)
	all := fmt.Sprint(got)
	if len(got) != 4 || !strings.Contains(all, "«s1» خاموش") || !strings.Contains(all, "«s3» ساخته") || !strings.Contains(all, "traffic80:3") || !strings.Contains(all, "«s2» حذف") {
		t.Fatal(all)
	}
}

func TestInvoiceReminders(t *testing.T) {
	acc := accounts.Account{ID: "a", Name: "P", InvoiceDay: 31, InvoicePaid: "2026-12-31"}
	for _, c := range []struct {
		m, d int
		key  string
	}{
		{1, 27, ""}, {1, 28, "invoice:a 2027-01-31"}, {1, 31, "invoice-day:a 2027-01-31"}, {2, 2, ""},
		{2, 3, "invoice-late:a 2027-02-03"}, {2, 5, "invoice-late:a 2027-02-03"}, {2, 6, "invoice-late:a 2027-02-06"},
		{2, 26, "invoice:a 2027-02-28"}, {3, 3, "invoice-late:a 2027-03-03"},
	} {
		got := ""
		for _, a := range invoiceAlerts(acc, time.Date(2027, time.Month(c.m), c.d, 12, 0, 0, 0, time.UTC)) {
			got = a.key + " " + a.period
		}
		if got != c.key {
			t.Errorf("%d/%d: %q, want %q", c.m, c.d, got, c.key)
		}
	}
	acc.InvoicePaid = "2027-01-31"
	if got := invoiceAlerts(acc, time.Date(2027, 2, 6, 12, 0, 0, 0, time.UTC)); len(got) != 0 {
		t.Error("paid, and still reminded:", got)
	}
}

func TestDaysToInvoice(t *testing.T) {
	for _, c := range []struct{ day, y, m, d, want int }{
		{5, 2026, 12, 31, 5}, {31, 2027, 2, 10, 18}, {30, 2027, 1, 31, 28}, {31, 2027, 1, 31, 0}, {15, 2027, 3, 16, 30},
	} {
		if got := daysToInvoice(c.day, time.Date(c.y, time.Month(c.m), c.d, 23, 0, 0, 0, time.UTC)); got != c.want {
			t.Errorf("%+v: got %d", c, got)
		}
	}
}
