package services

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"hector/backend/accounts"
	"hector/backend/hetzner"
	"hector/backend/types"
)

const testToken = "123456:abcdefghijklmnopqrstuvwxyz"

func mustJSON(v any) string {
	raw, _ := json.Marshal(v)
	return string(raw)
}

const web = `{"id":7,"name":"shop-web","status":"running","created":"2026-12-01T00:00:00Z","primary_disk_size":40,
	"server_type":{"name":"cx22","cores":2,"memory":4,"disk":40},"location":{"name":"fsn1","city":"Falkenstein","country":"DE"},
	"public_net":{"ipv4":{"ip":"203.0.113.7"}},"included_traffic":21990232555520,"outgoing_traffic":2968681394995}`

func TestBotLinksAndManages(t *testing.T) {
	setupPeople(t)
	var mu sync.Mutex
	var said, did []string
	asked := 0 // requests that Hetzner got
	bot := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			ChatID int64           `json:"chat_id"`
			Text   string          `json:"text"`
			Markup json.RawMessage `json:"reply_markup"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		defer mu.Unlock()
		if body.Text != "" {
			said = append(said, body.Text)
			t.Logf("SCREEN %s", mustJSON(body))
		}
		if strings.HasSuffix(r.URL.Path, "/getUpdates") {
			fmt.Fprint(w, `{"ok":true,"result":[]}`)
			return
		}
		if strings.HasSuffix(r.URL.Path, "/getChat") {
			if body.ChatID == 404 {
				fmt.Fprint(w, `{"ok":false,"description":"Bad Request: chat not found"}`)
				return
			}
			fmt.Fprint(w, `{"ok":true,"result":{"id":9,"type":"private","first_name":"Sara"}}`)
			return
		}
		fmt.Fprint(w, `{"ok":true,"result":{"username":"my_bot"}}`)
	}))
	defer bot.Close()
	cloud := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		asked++
		mu.Unlock()
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/servers/7/actions":
			fmt.Fprint(w, `{"actions":[{"id":1,"command":"reboot_server","status":"success","started":"2026-12-01T00:00:00Z"}],"meta":{}}`)
		case r.Method == http.MethodPost && r.URL.Path == "/servers/8/actions/reset_password":
			fmt.Fprint(w, `{"action":{"id":1,"status":"running"},"root_password":"s3cret"}`)
		case r.Method == http.MethodPut:
			mu.Lock()
			did = append(did, "rename")
			mu.Unlock()
			fmt.Fprintf(w, `{"server":%s}`, web)
		case r.Method != http.MethodGet:
			mu.Lock()
			did = append(did, strings.TrimPrefix(r.Method+" ", "POST ")+r.URL.Path)
			mu.Unlock()
			fmt.Fprint(w, `{"action":{"id":1,"status":"running"}}`)
		case r.URL.Path == "/images":
			fmt.Fprint(w, `{"images":[{"id":5,"type":"system","status":"available","description":"Ubuntu 24.04"},{"id":6,"type":"snapshot","status":"available","description":"before update"}],"meta":{}}`)
		case r.URL.Path == "/server_types":
			fmt.Fprint(w, `{"server_types":[{"id":1,"name":"cx32","cores":4,"memory":8,"disk":80,"locations":[{"name":"fsn1","available":true}],"prices":[{"location":"fsn1","price_monthly":{"net":"9.50","gross":"9.50"}}]}],"meta":{}}`)
		case r.URL.Path == "/servers":
			fmt.Fprintf(w, `{"servers":[%s,{"id":8,"name":"shop-db","status":"off","server_type":{"name":"cx32","cores":4,"memory":8}}],"meta":{"pagination":{"page":1,"next_page":null}}}`, web)
		case r.URL.Path == "/servers/8":
			fmt.Fprint(w, `{"server":{"id":8,"name":"shop-db","status":"off","server_type":{"name":"cx32","cores":4,"memory":8}}}`)
		case r.URL.Path == "/servers/7":
			fmt.Fprintf(w, `{"server":%s}`, web)
		case r.URL.Path == "/servers/7/metrics":
			fmt.Fprint(w, `{"metrics":{"time_series":{"cpu":{"values":[[1,"46"]]}}}}`)
		case r.URL.Path == "/actions/1":
			fmt.Fprint(w, `{"action":{"id":1,"status":"success","progress":100}}`)
		case r.URL.Path == "/pricing":
			fmt.Fprint(w, `{"pricing":{"currency":"EUR","server_types":[{"name":"cx22","prices":[{"location":"fsn1","price_monthly":{"net":"4.50","gross":"4.50"}}]}]}}`)
		default:
			fmt.Fprint(w, `{"meta":{},"locations":[],"ssh_keys":[],"isos":[],"datacenters":[]}`)
		}
	}))
	defer cloud.Close()

	oldStore, oldAPI, oldEvery := accountStore, botAPI, followEvery
	followEvery = 10 * time.Millisecond
	store, err := accounts.New("", "", cloud.URL, "token")
	if err != nil {
		t.Fatal(err)
	}
	accountStore, botAPI = store, map[string]string{"telegram": bot.URL, "bale": bot.URL}
	t.Cleanup(func() {
		_ = BotDelete("bale")
		accountStore, botAPI, followEvery, botsData = oldStore, oldAPI, oldEvery, botsFile{}
	})
	ctx, acc := context.Background(), store.List()[0].ID
	owner, _ := identityOf(OwnerID)
	linked := func(kind string, chat int64) bool { _, ok := chatUser(kind, chat); return ok }

	for _, bad := range []string{"", "hello", "1:x/../y", testToken + "/x"} {
		if BotSave(ctx, "bale", bad) == nil {
			t.Errorf("token %q accepted", bad)
		}
	}
	if err := BotSave(ctx, "bale", testToken); err != nil {
		t.Fatal(err)
	}
	if info := Bots(owner)[1]; info.Username != "my_bot" || strings.Contains(info.TokenHint, "efgh") {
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
	yes := func(at time.Time) string { return fmt.Sprintf("y:%s:7:reboot:%d", acc, at.Unix()) }

	// nobody is linked yet, and a wrong code changes nothing
	code, err := BotCode(owner, "bale")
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
	send(5, "private", "callback_query", "a:"+acc+":7:reboot")
	send(5, "private", "callback_query", yes(time.Now().Add(-time.Hour)))
	send(5, "private", "callback_query", "y:"+acc+":7:rebuild:"+fmt.Sprint(time.Now().Unix()))
	if len(did) != 0 {
		t.Fatal("done without a fresh yes:", did)
	}
	send(5, "private", "callback_query", yes(time.Now()))
	if len(did) != 1 || did[0] != "/servers/7/actions/reboot" {
		t.Fatal(did)
	}
	heard := func(want string) bool {
		for range 200 {
			mu.Lock()
			all := strings.Join(said, "\n")
			mu.Unlock()
			if strings.Contains(all, want) {
				return true
			}
			time.Sleep(10 * time.Millisecond)
		}
		return false
	}
	if !heard("✅ ریبوت شد") {
		t.Fatal("the end of the action was not reported", said)
	}
	send(5, "private", "callback_query", "s:"+acc)
	for _, c := range []struct{ text, want string }{{"/start", "پروژه‌ها"}, {"203.0.113", "Falkenstein"}, {"shop", "نتیجه"}, {"nothing", "پیدا نشد"}, {"/invoices", "فاکتور"}, {"/servers", "shop-web"}} {
		mu.Lock()
		said = nil
		mu.Unlock()
		if send(5, "private", "message", c.text); !heard(c.want) {
			t.Errorf("%q answered %q", c.text, said)
		}
	}
	if n := len(fmt.Sprintf("y:%s:%d:create_image:%d", acc, int64(1e12), time.Now().Unix())); n > 64 {
		t.Fatal("button data is too long:", n)
	}

	// only an open project asks Hetzner: the lists show what is known
	quiet := asked
	send(5, "private", "message", "/servers")
	send(5, "private", "message", "shop")
	send(5, "private", "message", "/start")
	send(5, "private", "callback_query", "h")
	send(5, "private", "callback_query", "n")
	if asked != quiet {
		t.Fatal("a list asked Hetzner")
	}

	// deleting takes the server's exact name, typed right after the question
	count := func() int { mu.Lock(); defer mu.Unlock(); return len(did) }
	before := count()
	send(5, "private", "callback_query", fmt.Sprintf("y:%s:7:delete:%d", acc, time.Now().Unix()))
	send(5, "private", "message", "shop-web")
	send(5, "private", "callback_query", "w:"+acc+":7:delete")
	send(5, "private", "message", "shop-we")
	send(5, "private", "message", "shop-web")
	send(5, "private", "callback_query", "w:"+acc+":7:delete")
	send(5, "private", "callback_query", "h")
	send(5, "private", "message", "shop-web")
	if count() != before {
		t.Fatal("deleted without the name:", did)
	}
	send(5, "private", "callback_query", "w:"+acc+":7:delete")
	send(5, "private", "message", "shop-web")
	if count() != before+1 || did[before] != "DELETE /servers/7" || !heard("حذف شد") {
		t.Fatal(did)
	}
	send(5, "private", "callback_query", "w:"+acc+":7:rebuild:6")
	send(5, "private", "message", "shop-web")
	send(5, "private", "callback_query", "w:"+acc+":7:rename")
	send(5, "private", "message", "web-2")
	if got := fmt.Sprint(did[before+1:]); got != "[/servers/7/actions/rebuild rename]" {
		t.Fatal(got)
	}
	send(5, "private", "callback_query", fmt.Sprintf("y:%s:8:password:%d", acc, time.Now().Unix()))
	if !heard("s3cret") {
		t.Fatal("the new password was not shown", said)
	}
	for _, s := range []screen{
		manageScreen(ctx, acc, 7), usageScreen(ctx, acc, 7, "24H"), historyScreen(ctx, acc, 7),
		wantScreen(ctx, acc, 7, "rescale", "", time.Now()), wantScreen(ctx, acc, 7, "rebuild", "", time.Now()),
		wantScreen(ctx, acc, 7, "delete", "", time.Now()), wantScreen(ctx, acc, 7, "rdns", "", time.Now()), askScreen(ctx, acc, 7, "rescale", "cx32", time.Now()),
	} {
		checkScreen(t, s)
		if all := strings.Join(s.doc, "\n"); strings.Contains(all, "انجام نشد") {
			t.Error(all)
		}
		for _, row := range s.keys {
			for _, b := range row {
				if len(b.Data) > 64 {
					t.Error("button data is too long:", b.Data)
				}
			}
		}
	}

	send(5, "private", "callback_query", "i:"+acc+":2026-12-19")
	send(5, "private", "callback_query", "i:"+acc+":2026-11-19")
	if a, _ := store.Get(acc); a.InvoicePaid != "2026-12-19" {
		t.Fatal("paid up to", a.InvoicePaid)
	}

	// a limited admin gets in with a numeric ID and has only their own access
	if err := UserSave("", "sara", "long-enough", true, []string{"other"}); err != nil {
		t.Fatal(err)
	}
	sara, _ := identityOf(Users()[0].ID)
	if _, err := BotClaim(ctx, sara, "bale", 404); !errors.Is(err, ErrBotChat) {
		t.Fatal(err)
	}
	if _, err := BotClaim(ctx, sara, "bale", 5); !errors.Is(err, ErrBotTaken) {
		t.Fatal("took the owner's chat", err)
	}
	if name, err := BotClaim(ctx, sara, "bale", 9); err != nil || name != "Sara" {
		t.Fatal(name, err)
	}
	if err := BotUnlink(sara, "bale", 5); err != nil || !linked("bale", 5) {
		t.Fatal("removed the owner's chat", err)
	}
	if got := Bots(sara)[1]; len(got.Chats) != 1 || got.TokenHint != "••••" {
		t.Fatalf("%+v", got)
	}
	last := func(data string) string {
		mu.Lock()
		said = nil
		mu.Unlock()
		send(9, "private", "callback_query", data)
		return strings.Join(said, "\n")
	}
	for _, data := range []string{"s:" + acc, "v:" + acc + ":7", "i:" + acc + ":2027-12-19", "m:" + acc + ":7", yes(time.Now())} {
		if got := last(data); !strings.Contains(got, "دسترسی ندارد") {
			t.Errorf("%s: %q", data, got)
		}
	}
	if got := last("s:*"); strings.Contains(got, "shop") || strings.Contains(got, "Default") {
		t.Error("sees another project:", got)
	}
	// now they may look at the project, but still change nothing
	if err := UserSave(sara.ID, "sara", "", true, []string{acc}); err != nil {
		t.Fatal(err)
	}
	if got := last("v:" + acc + ":7"); !strings.Contains(got, "Falkenstein") {
		t.Error(got)
	}
	total := count()
	if got := last("w:" + acc + ":7:delete"); !strings.Contains(got, "دسترسی ندارد") {
		t.Error("a read-only admin may delete", got)
	}
	if got := last(yes(time.Now())); !strings.Contains(got, "دسترسی ندارد") || count() != total {
		t.Error("a read-only admin rebooted", got, did)
	}
	sara, _ = identityOf(sara.ID)
	for _, row := range serverScreen(ctx, acc, 7, "").forUser(sara).keys {
		for _, b := range row {
			if strings.HasPrefix(b.Data, "a:") || strings.HasPrefix(b.Data, "m:") {
				t.Error("shows", b.Text)
			}
		}
	}
	if err := UserDelete(sara.ID); err != nil || linked("bale", 9) {
		t.Fatal("a deleted admin is still linked", err)
	}

	day := 19
	if _, err := store.Update(ctx, acc, "A<b> & co", "", "", false, nil, &day, nil); err != nil {
		t.Fatal(err)
	}
	for _, s := range []screen{
		homeScreen(owner), serversScreen(ctx, owner, "*", 0), serverScreen(ctx, acc, 7, "✅ ریبوت شد"), serverScreen(ctx, acc, 8, ""),
		askScreen(ctx, acc, 7, "poweroff", "", time.Now()), progressScreen(&follow{acc, "reboot", "shop-web", 7, 1}, 40), invoicesScreen(owner, ""),
	} {
		checkScreen(t, s)
	}

	// an expired link does nothing, a new one ends the one before
	old, _ := BotCode(owner, "bale")
	fresh, _ := BotCode(owner, "bale")
	send(8, "private", "message", "/start "+old)
	botsLive["bale"].codes[OwnerID] = botCode{fresh, time.Now().Add(-time.Second)}
	send(8, "private", "message", "/start "+fresh)
	if linked("bale", 8) {
		t.Fatal("an old link worked")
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
	if err := BotUnlink(owner, "bale", 5); err != nil || linked("bale", 5) {
		t.Fatal("still linked", err)
	}
}

// Telegram refuses a message with an unclosed or unknown tag.
func checkScreen(t *testing.T, s screen) {
	t.Helper()
	body := s.body("telegram", 1)
	t.Logf("LOOK %s", mustJSON(body))
	d := xml.NewDecoder(strings.NewReader("<x>" + strings.ReplaceAll(body["text"].(string), " expandable", "") + "</x>"))
	for {
		token, err := d.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err, body["text"])
		}
		if tag, ok := token.(xml.StartElement); ok && !slices.Contains([]string{"x", "b", "code", "blockquote"}, tag.Name.Local) {
			t.Fatal("tag", tag.Name.Local)
		}
	}
	if left := strings.IndexFunc(render("bale", strings.Join(s.doc, "")), func(r rune) bool { return r < 32 && r != '\n' }); left >= 0 {
		t.Fatal("a mark is left in the text for Bale")
	}
}

func TestRender(t *testing.T) {
	text := bold("a<b*c") + "\n" + code("1.2.3.4") + "\n" + quote("x")
	if got := render("telegram", text); got != "\u200f\u2068<b>a&lt;b*c</b>\u2069\n\u200f\u2068<code>1.2.3.4</code>\u2069\n<blockquote>\u200fx</blockquote>" {
		t.Errorf("%q", got)
	}
	if got := render("bale", text); got != "\u200f\u2068*a<b∗c*\u2069\n\u200f\u20681.2.3.4\u2069\n\u200fx" {
		t.Errorf("%q", got)
	}
	if got := num("%.1f از %d.", 52.1, 30); got != "۵۲٫۱ از ۳۰." {
		t.Errorf("%q", got)
	}
}

func TestServerAlerts(t *testing.T) {
	now := time.Now()
	out := uint64(85)
	srv := func(id int64, status string) hetzner.Server { return hetzner.Server{ID: id, Name: fmt.Sprint("s", id), Status: status} }
	seen, got := serverAlerts(accounts.Account{ID: "p", Name: "P"}, nil, []hetzner.Server{srv(1, "running"), srv(2, "off")}, now)
	if len(got) != 0 {
		t.Fatal("the first look is not news", got)
	}
	seen, got = serverAlerts(accounts.Account{ID: "p", Name: "P"}, seen, []hetzner.Server{srv(1, "stopping"), srv(2, "off")}, now)
	if len(got) != 0 {
		t.Fatal(got)
	}
	busy := srv(3, "running")
	busy.IncludedTraffic, busy.OutgoingTraffic = 100, &out
	_, got = serverAlerts(accounts.Account{ID: "p", Name: "P"}, seen, []hetzner.Server{srv(1, "off"), busy}, now)
	all := fmt.Sprint(got)
	if len(got) != 4 || !strings.Contains(all, bold("s1")+" خاموش") || !strings.Contains(all, bold("s3")+" ساخته") || !strings.Contains(all, "traffic80:3") || !strings.Contains(all, bold("s2")+" حذف") {
		t.Fatal(all)
	}
}

func TestLastFleet(t *testing.T) {
	setupPeople(t)
	reset := func() { lastMu.Lock(); lastSeen = nil; lastMu.Unlock() }
	reset()
	t.Cleanup(reset)
	item := func(id int64, status string) types.FleetItem { return types.FleetItem{ID: id, Status: status, Price: 5} }
	rememberFleet("p", &types.Fleet{Servers: []types.FleetItem{item(1, "running"), item(2, "running")}})
	before := LastFleet("p")
	off := item(2, "off")
	rememberServer("p", 2, &off)
	rememberServer("p", 1, nil)
	rememberServer("unknown", 1, &off)
	reset() // a restart
	if f := LastFleet("p"); f == nil || len(f.Servers) != 1 || f.Servers[0].Status != "off" || f.Summary.Monthly != 5 || f.Summary.Running != 0 {
		t.Fatalf("%+v", f)
	}
	if len(before.Servers) != 2 || before.Servers[1].Status != "running" {
		t.Fatal("changed a fleet someone else holds")
	}
	if rememberFleet("p", nil); LastFleet("p") != nil || LastFleet("unknown") != nil {
		t.Fatal("not forgotten")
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
