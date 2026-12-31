package services

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"hector/backend/config"
)

func TestCache(t *testing.T) {
	old := config.Cfg
	t.Cleanup(func() { config.Cfg = old; redis = redisClient{} })
	type thing struct{ Name string }
	c := newTTLCache[*thing]("test")
	check := func(store string) {
		t.Helper()
		c.set("a", &thing{"web"}, time.Minute)
		c.set("old", &thing{"db"}, -time.Second)
		if v, ok := c.get("a"); !ok || v.Name != "web" {
			t.Fatal(store, "lost an entry")
		}
		if _, ok := c.get("old"); ok {
			t.Fatal(store, "answered with an expired entry")
		}
		if v, ok := c.last("old"); !ok || v.Name != "db" {
			t.Fatal(store, "forgot the last answer")
		}
		if s := Cache(); s.Store != store || s.Entries < 2 {
			t.Fatalf("%+v", s)
		}
		c.del("a")
		if _, ok := c.last("a"); ok {
			t.Fatal(store, "kept a deleted entry")
		}
	}

	config.Cfg = &config.Config{}
	check("memory")

	// set up but away: the panel goes on in memory
	dir, err := os.MkdirTemp("/tmp", "redis") // socket paths are short
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	socket := filepath.Join(dir, "s")
	config.Cfg = &config.Config{RedisSocket: socket}
	check("memory")
	if Cache().Problem == "" {
		t.Fatal("a missing Redis must be reported")
	}

	bin, err := exec.LookPath("redis-server")
	if err != nil {
		t.Skip("redis-server is not installed")
	}
	server := exec.Command(bin, "--port", "0", "--unixsocket", socket, "--save", "")
	if err := server.Start(); err != nil {
		t.Fatal(err)
	}
	defer server.Process.Kill()
	for range 50 {
		redis = redisClient{}
		if _, err = redis.do("SET", "someone-else", "x"); err == nil {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if err != nil {
		t.Fatal(err)
	}
	check("redis")
	if err := CacheClear(); err != nil {
		t.Fatal(err)
	}
	if _, ok := c.last("old"); ok || Cache().Entries != 0 {
		t.Fatal("clearing left entries")
	}
	if v, _ := redis.do("GET", "someone-else"); v != "x" {
		t.Fatal("clearing deleted a key that is not the panel's")
	}
}
