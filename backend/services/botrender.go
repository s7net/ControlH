package services

import (
	"context"
	"html"
	"slices"
	"strings"
)

// How a screen looks in each messenger. Telegram draws headings and folding
// parts ("rich messages"); Bale, and Telegram if it refuses one, gets the same
// content as lines of text. No tables: Telegram orders their columns from left
// to right even in a Persian message.

// Bold and copyable parts are marked with control characters until then.
func bold(s string) string { return "\x01" + s + "\x02" }
func code(s string) string { return "\x03" + s + "\x04" }

var (
	telegramMarks = strings.NewReplacer("\x01", "<b>", "\x02", "</b>", "\x03", "<code>", "\x04", "</code>")
	// Bale reads every text as Markdown and has no escapes
	baleMarks = strings.NewReplacer("*", "∗", "\x01", "*", "\x02", "*", "\x03", "", "\x04", "")
)

func render(kind, text string) string {
	// each line reads right to left, also one that starts with a server name
	text = "\u200f" + strings.ReplaceAll(text, "\n", "\n\u200f")
	if kind == "telegram" {
		return telegramMarks.Replace(html.EscapeString(text))
	}
	return baleMarks.Replace(text)
}

// block is one part of a screen, made with the functions below.
type block struct {
	tag         string // h3, p, footer, details
	title, text string
}

func head(text string) block { return block{tag: "h3", text: text} }
func para(text string) block { return block{tag: "p", text: text} }
func hint(text string) block { return block{tag: "footer", text: text} }

// more stays folded until someone opens it.
func more(title, text string) block { return block{tag: "details", title: title, text: text} }

func richText(s string) string {
	return strings.ReplaceAll(telegramMarks.Replace(html.EscapeString(s)), "\n", "<br>")
}

// rich is the screen in Telegram's rich HTML; "" = it is only text.
func (s screen) rich() string {
	var b strings.Builder
	for _, part := range s.doc {
		if part.tag == "details" {
			b.WriteString("<details><summary>" + richText(part.title) + "</summary><p>" + richText(part.text) + "</p></details>")
			continue
		}
		b.WriteString("<" + part.tag + ">" + richText(part.text) + "</" + part.tag + ">")
	}
	return b.String()
}

// plain is the same as lines of text.
func (s screen) plain() string {
	if len(s.doc) == 0 {
		return s.text
	}
	var parts []string
	for _, part := range s.doc {
		if part.tag == "h3" {
			part.text = bold(part.text)
		}
		parts = append(parts, part.text)
	}
	return strings.Join(parts, "\n\n")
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

// grid puts buttons side by side.
func grid(list []button, columns int) [][]button {
	var out [][]button
	for row := range slices.Chunk(list, columns) {
		out = append(out, row)
	}
	return out
}

type screen struct {
	text   string  // a short message, or
	doc    []block // a laid out one
	keys   [][]button
	menu   bool     // brings the buttons under the text field
	follow *follow  // a running action whose end belongs in this message
	ask    *waiting // the next message is the answer to this
	secret *screen  // a second message, with a password
}

// The buttons under the text field send their label as a message.
const (
	menuHome     = "🏠 خانه"
	menuServers  = "🖥 سرورها"
	menuInvoices = "🧾 فاکتورها"
)

func (s screen) body(kind string, chat int64) map[string]any {
	b := map[string]any{"chat_id": chat, "text": render(kind, s.plain())}
	if kind == "telegram" {
		b["parse_mode"] = "HTML"
	}
	if s.menu {
		b["reply_markup"] = map[string]any{
			"keyboard":        [][]button{{{Text: menuHome}, {Text: menuServers}, {Text: menuInvoices}}},
			"resize_keyboard": true, "is_persistent": true,
		}
	} else if len(s.keys) > 0 {
		b["reply_markup"] = map[string]any{"inline_keyboard": s.keys}
	}
	return b
}

func sendBot(ctx context.Context, kind, token string, chat int64, s screen) error {
	return deliver(ctx, kind, token, "sendRichMessage", "sendMessage", s, s.body(kind, chat))
}

func deliver(ctx context.Context, kind, token, richMethod, method string, s screen, body map[string]any) error {
	if rich := s.rich(); kind == "telegram" && rich != "" {
		b := map[string]any{"rich_message": map[string]any{"html": rich, "is_rtl": true, "skip_entity_detection": true}}
		for k, v := range body {
			if k != "text" && k != "parse_mode" {
				b[k] = v
			}
		}
		err := callBot(ctx, kind, token, richMethod, b, nil)
		// only an answer of "no" is worth a second try as text
		if err == nil || !strings.Contains(err.Error(), "Bad Request") || strings.Contains(err.Error(), "not modified") {
			return err
		}
	}
	return callBot(ctx, kind, token, method, body, nil)
}
