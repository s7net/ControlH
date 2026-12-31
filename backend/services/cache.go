package services

import (
	"encoding/json"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Answers from Hetzner are kept in Redis when ctrlh has set it up, and in the
// panel's memory otherwise or while Redis is away.

// Redis may hold other keys, clearing touches only these.
const cachePrefix = "controlh:"

// lastKnown is how long an answer stays readable through last.
const lastKnown = 24 * time.Hour

type ttlCache[T any] struct {
	name  string // "" = never in Redis
	mu    sync.Mutex
	items map[string]ttlEntry[T]
}

type ttlEntry[T any] struct {
	Val T         `json:"val"`
	Exp time.Time `json:"exp"`
}

var (
	cacheHits, cacheMisses atomic.Int64
	caches                 []interface {
		size() int
		clear()
	}
)

func newTTLCache[T any](name string) *ttlCache[T] {
	c := &ttlCache[T]{name: name, items: map[string]ttlEntry[T]{}}
	caches = append(caches, c)
	return c
}

func (c *ttlCache[T]) key(key string) string { return cachePrefix + c.name + ":" + key }

func (c *ttlCache[T]) entry(key string) (ttlEntry[T], bool) {
	if c.name != "" {
		if reply, err := redis.do("GET", c.key(key)); err == nil {
			var e ttlEntry[T]
			raw, ok := reply.(string)
			return e, ok && json.Unmarshal([]byte(raw), &e) == nil
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.items[key]
	return e, ok
}

func (c *ttlCache[T]) get(key string) (T, bool) {
	e, ok := c.entry(key)
	if !ok || time.Now().After(e.Exp) {
		cacheMisses.Add(1)
		var zero T
		return zero, false
	}
	cacheHits.Add(1)
	return e.Val, true
}

// last returns the newest answer, also when it is too old for get.
func (c *ttlCache[T]) last(key string) (T, bool) {
	e, ok := c.entry(key)
	return e.Val, ok
}

func (c *ttlCache[T]) set(key string, val T, ttl time.Duration) {
	e := ttlEntry[T]{Val: val, Exp: time.Now().Add(ttl)}
	if c.name != "" {
		if raw, err := json.Marshal(e); err == nil {
			keep := strconv.FormatInt(max(ttl, lastKnown).Milliseconds(), 10)
			if _, err := redis.do("SET", c.key(key), string(raw), "PX", keep); err == nil {
				return
			}
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.items[key] = e
}

func (c *ttlCache[T]) del(key string) {
	if c.name != "" {
		_, _ = redis.do("DEL", c.key(key))
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.items, key)
}

func (c *ttlCache[T]) size() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(c.items)
}

func (c *ttlCache[T]) clear() {
	c.mu.Lock()
	defer c.mu.Unlock()
	clear(c.items)
}

// CacheStats is what the settings page shows. Hits and misses count from the
// panel's start.
type CacheStats struct {
	Store   string `json:"store"`   // redis or memory
	Problem string `json:"problem"` // why Redis is set up but not in use
	Entries int    `json:"entries"`
	Bytes   int64  `json:"bytes"` // memory Redis uses
	Hits    int64  `json:"hits"`
	Misses  int64  `json:"misses"`
}

func redisKeys() ([]string, error) {
	// shortcut: KEYS reads every key, fine for the few of one panel, use SCAN when Redis is shared
	reply, err := redis.do("KEYS", cachePrefix+"*")
	if err != nil {
		return nil, err
	}
	list, _ := reply.([]any)
	keys := make([]string, 0, len(list))
	for _, k := range list {
		if s, ok := k.(string); ok {
			keys = append(keys, s)
		}
	}
	return keys, nil
}

func Cache() CacheStats {
	s := CacheStats{Store: "memory", Hits: cacheHits.Load(), Misses: cacheMisses.Load()}
	for _, c := range caches {
		s.Entries += c.size()
	}
	keys, err := redisKeys()
	if err != nil {
		if redisSocket() != "" {
			s.Problem = err.Error()
		}
		return s
	}
	s.Store, s.Entries = "redis", s.Entries+len(keys)
	if reply, err := redis.do("INFO", "memory"); err == nil {
		text, _ := reply.(string)
		for _, line := range strings.Split(text, "\r\n") {
			if n, ok := strings.CutPrefix(line, "used_memory:"); ok {
				s.Bytes, _ = strconv.ParseInt(n, 10, 64)
			}
		}
	}
	return s
}

func CacheClear() error {
	for _, c := range caches {
		c.clear()
	}
	if redisSocket() == "" {
		return nil
	}
	keys, err := redisKeys()
	if err != nil || len(keys) == 0 {
		return err
	}
	_, err = redis.do(append([]string{"DEL"}, keys...)...)
	return err
}
