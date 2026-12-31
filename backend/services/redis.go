package services

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"

	"hector/backend/config"
)

// The few Redis commands the cache needs, over a unix socket.

const (
	redisTimeout = time.Second
	redisPause   = 5 * time.Second // without Redis the panel must not wait on every request
)

var errRedisDown = errors.New("redis is not available")

type redisClient struct {
	mu    sync.Mutex
	conn  net.Conn
	r     *bufio.Reader
	retry time.Time
}

var redis redisClient

// redisSocket is empty when the cache lives in the panel's own memory.
func redisSocket() string {
	if config.Cfg == nil || config.Cfg.RedisSocket == "off" {
		return ""
	}
	return config.Cfg.RedisSocket
}

func (c *redisClient) do(args ...string) (any, error) {
	socket := redisSocket()
	if socket == "" {
		return nil, errRedisDown
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.conn == nil {
		if time.Now().Before(c.retry) {
			return nil, errRedisDown
		}
		conn, err := net.DialTimeout("unix", socket, redisTimeout)
		if err != nil {
			c.retry = time.Now().Add(redisPause)
			return nil, err
		}
		c.conn, c.r = conn, bufio.NewReader(conn)
	}
	var b strings.Builder
	fmt.Fprintf(&b, "*%d\r\n", len(args))
	for _, a := range args {
		fmt.Fprintf(&b, "$%d\r\n%s\r\n", len(a), a)
	}
	_ = c.conn.SetDeadline(time.Now().Add(redisTimeout))
	_, err := io.WriteString(c.conn, b.String())
	var reply any
	if err == nil {
		reply, err = readRedis(c.r)
	}
	if err != nil {
		c.conn.Close()
		c.conn, c.retry = nil, time.Now().Add(redisPause)
		return nil, err
	}
	if refused, ok := reply.(error); ok {
		return nil, refused
	}
	return reply, nil
}

// readRedis returns a string, an int64, a list, nil, or an error Redis sent.
func readRedis(r *bufio.Reader) (any, error) {
	line, err := r.ReadString('\n')
	if err != nil {
		return nil, err
	}
	line = strings.TrimRight(line, "\r\n")
	if line == "" {
		return nil, errors.New("redis: empty reply")
	}
	kind, rest := line[0], line[1:]
	switch kind {
	case '+':
		return rest, nil
	case '-':
		return errors.New("redis: " + rest), nil
	}
	n, err := strconv.ParseInt(rest, 10, 64)
	if err != nil {
		return nil, err
	}
	switch {
	case kind == ':':
		return n, nil
	case n < 0:
		return nil, nil
	case kind == '$':
		buf := make([]byte, n+2)
		if _, err := io.ReadFull(r, buf); err != nil {
			return nil, err
		}
		return string(buf[:n]), nil
	case kind == '*':
		list := make([]any, n)
		for i := range list {
			if list[i], err = readRedis(r); err != nil {
				return nil, err
			}
		}
		return list, nil
	}
	return nil, fmt.Errorf("redis: unknown reply %q", line)
}
