package services

import (
	"encoding/json"
	"log"
	"maps"
	"os"
	"slices"
	"sync"

	"hector/backend/types"
)

// The servers of each project as they were when someone last opened it. The
// lists of projects show this, so only an open project uses its proxy. It is on
// disk to survive a restart, unlike the caches.

var (
	lastMu    sync.Mutex
	lastSeen  map[string]*types.Fleet // the fleets are replaced, never changed
	lastFleet = "last-fleet.json"
)

// loadLast needs lastMu.
func loadLast() {
	if lastSeen != nil {
		return
	}
	lastSeen = map[string]*types.Fleet{}
	raw, err := os.ReadFile(dataPath(lastFleet))
	if err == nil {
		err = json.Unmarshal(raw, &lastSeen)
	}
	if err != nil && !os.IsNotExist(err) {
		log.Printf("[fleet] the last known servers cannot be read: %v", err)
	}
	if lastSeen == nil { // the file said null
		lastSeen = map[string]*types.Fleet{}
	}
}

// setLast saves the fleet of a project, nil removes it. Needs lastMu.
func setLast(accountID string, fleet *types.Fleet) {
	next := maps.Clone(lastSeen)
	if fleet == nil {
		delete(next, accountID)
	} else {
		next[accountID] = fleet
	}
	lastSeen = next
	raw, err := json.Marshal(next)
	path := dataPath(lastFleet)
	if err == nil {
		err = os.WriteFile(path+".tmp", raw, 0o600)
	}
	if err == nil {
		err = os.Rename(path+".tmp", path)
	}
	if err != nil { // still in memory
		log.Printf("[fleet] the last known servers were not saved: %v", err)
	}
}

// LastFleet never asks Hetzner; nil = the project was not opened yet.
func LastFleet(accountID string) *types.Fleet {
	lastMu.Lock()
	defer lastMu.Unlock()
	loadLast()
	return lastSeen[accountID]
}

func rememberFleet(accountID string, fleet *types.Fleet) {
	lastMu.Lock()
	defer lastMu.Unlock()
	loadLast()
	setLast(accountID, fleet)
}

// rememberServer updates one server in what is known, item nil = it is gone.
func rememberServer(accountID string, id int64, item *types.FleetItem) {
	lastMu.Lock()
	defer lastMu.Unlock()
	loadLast()
	old := lastSeen[accountID]
	if old == nil {
		return
	}
	next := *old
	next.Servers = slices.Clone(old.Servers)
	at := slices.IndexFunc(next.Servers, func(s types.FleetItem) bool { return s.ID == id })
	switch {
	case item == nil && at >= 0:
		next.Servers = slices.Delete(next.Servers, at, at+1)
	case item != nil && at >= 0:
		next.Servers[at] = *item
	case item != nil:
		next.Servers = append(next.Servers, *item)
	}
	next.Summary.Total, next.Summary.Running, next.Summary.Monthly = len(next.Servers), 0, 0
	for _, s := range next.Servers {
		if s.Status == "running" {
			next.Summary.Running++
		}
		if !s.PriceUnknown {
			next.Summary.Monthly += s.Price
		}
	}
	setLast(accountID, &next)
}
