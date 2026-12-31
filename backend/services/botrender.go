package services

import (
	"context"
	"html"
	"slices"
	"strings"
)

// How a screen looks in the messengers: a bold title, then parts with an empty
// line between them, and quotes for figures that belong together. Telegram's
// "rich messages" are not used: they show Persian tables the wrong way round and
// put no space between paragraphs.

// Styled parts are marked with control characters until render. A name or
// address is also isolated (U+2068, U+2069), or it would swap places with the
// numbers next to it.
func bold(s string) string { return "\u2068\x01" + s + "\x02\u2069" }
func code(s string) string { return "\u2068\x03" + s + "\x04\u2069" }

func quote(s string) string { return "\x05" + s + "\x06" }

// fold is a quote that shows its first lines until someone opens it.
func fold(s string) string { return "\x07" + s + "\x06" }

var (
	telegramMarks = strings.NewReplacer("\x01", "<b>", "\x02", "</b>", "\x03", "<code>", "\x04", "</code>",
		"\x05", "<blockquote>", "\x06", "</blockquote>", "\x07", "<blockquote expandable>")
	// Bale reads every text as Markdown and has no escapes
	baleMarks = strings.NewReplacer("*", "∗", "\x01", "*", "\x02", "*", "\x03", "", "\x04", "", "\x05", "", "\x06", "", "\x07", "")
	// the mark of a line belongs inside the quote that starts there
	quoteStart = strings.NewReplacer("\u200f\x05", "\x05\u200f", "\u200f\x07", "\x07\u200f")
)

func render(kind, text string) string {
	// each line reads right to left, also one that starts with a server name
	text = quoteStart.Replace("\u200f" + strings.ReplaceAll(text, "\n", "\n\u200f"))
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

// grid puts buttons side by side.
func grid(list []button, columns int) [][]button {
	var out [][]button
	for row := range slices.Chunk(list, columns) {
		out = append(out, row)
	}
	return out
}

type screen struct {
	doc    []string // its parts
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
	b := map[string]any{"chat_id": chat, "text": render(kind, strings.Join(s.doc, "\n\n"))}
	if kind == "telegram" {
		b["parse_mode"] = "HTML"
	}
	if s.menu {
		b["reply_markup"] = map[string]any{
			"keyboard":        [][]button{{{Text: menuHome}, {Text: menuServers}, {Text: menuInvoices}}},
			"resize_keyboard": true, "is_persistent": true,
		}
	} else if len(s.keys) > 0 {
		var rows [][]button
		for _, row := range s.keys {
			row = slices.Clone(row)
			for i := range row {
				row[i].Text = "\u200f" + row[i].Text // right to left, also with a Latin name first
			}
			rows = append(rows, row)
		}
		b["reply_markup"] = map[string]any{"inline_keyboard": rows}
	}
	return b
}

func sendBot(ctx context.Context, kind, token string, chat int64, s screen) error {
	return callBot(ctx, kind, token, "sendMessage", s.body(kind, chat), nil)
}
