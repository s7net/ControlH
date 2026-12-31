package services

import (
	"context"
	"fmt"
	"strings"
	"time"

	"hector/backend/hetzner"
	"hector/backend/types"
)

const floatingIPTTL = 20 * time.Second

var floatingIPCache = newTTLCache[*types.FloatingIPsView]("floating-ips")

var allowedFloatingIPActions = map[string]bool{
	"assign":            true,
	"unassign":          true,
	"change_dns_ptr":    true,
	"change_protection": true,
}

// FloatingIPs lists all Floating IPs in the selected Hetzner account, enriched
// with assigned server names and monthly prices.
func FloatingIPs(ctx context.Context, accountID string, fresh bool) (*types.FloatingIPsView, error) {
	accID, c, err := clientFor(accountID)
	if err != nil {
		return nil, err
	}
	if !fresh {
		if v, ok := floatingIPCache.get(accID); ok {
			return v, nil
		}
	}

	fips, err := c.FloatingIPs(ctx)
	if err != nil {
		return nil, err
	}

	serverNames := map[int64]string{}
	if servers, err := c.Servers(ctx); err == nil {
		for _, s := range servers {
			serverNames[s.ID] = s.Name
		}
	}

	idx, _ := prices(ctx, accID, c)

	view := &types.FloatingIPsView{
		Currency:    currencyOr(idx, "EUR"),
		FetchedAt:   time.Now().UTC(),
		FloatingIPs: make([]types.FloatingIPItem, 0, len(fips)),
	}

	for _, f := range fips {
		item := toFloatingIPItem(f, serverNames, idx)
		view.FloatingIPs = append(view.FloatingIPs, item)

		view.Summary.Total++
		if item.ServerID != nil {
			view.Summary.Assigned++
		} else {
			view.Summary.Unassigned++
		}
		if strings.EqualFold(item.Type, "ipv6") {
			view.Summary.IPv6++
		} else {
			view.Summary.IPv4++
		}
		view.Summary.Monthly += item.Price
	}

	floatingIPCache.set(accID, view, floatingIPTTL)
	return view, nil
}

func toFloatingIPItem(f hetzner.FloatingIP, serverNames map[int64]string, idx *pricingIndex) types.FloatingIPItem {
	family := "IPv4"
	if strings.EqualFold(f.Type, "ipv6") {
		family = "IPv6"
	}

	rdns := make([]types.RDNSRow, 0, len(f.DNSPtr))
	for _, entry := range f.DNSPtr {
		rdns = append(rdns, types.RDNSRow{
			Family: family,
			IP:     entry.IP,
			DNSPtr: entry.DNSPtr,
		})
	}
	// Always expose at least one editable PTR row.
	if len(rdns) == 0 && f.IP != "" {
		ip := strings.Split(f.IP, "/")[0]
		rdns = append(rdns, types.RDNSRow{
			Family: family,
			IP:     ip,
			DNSPtr: "",
		})
	}

	serverName := ""
	if f.Server != nil {
		serverName = serverNames[*f.Server]
	}

	return types.FloatingIPItem{
		ID:          f.ID,
		Name:        f.Name,
		Description: f.Description,
		IP:          f.IP,
		Type:        strings.ToLower(f.Type),
		ServerID:    f.Server,
		ServerName:  serverName,
		Location: types.LocationInfo{
			Code:    locCode(f.HomeLocation.Name),
			City:    f.HomeLocation.City,
			Country: f.HomeLocation.Country,
			Zone:    f.HomeLocation.NetworkZone,
		},
		DNSPtr:        rdns,
		Blocked:       f.Blocked,
		ProtectDelete: f.Protection.Delete,
		Price:         floatingIPMonthlyPrice(idx, f.Type, f.HomeLocation.Name),
		Created:       f.Created,
	}
}

// FloatingIPCreate allocates a new Floating IP. Either Location or ServerID
// must be provided.
func FloatingIPCreate(ctx context.Context, accountID string, req types.FloatingIPCreateRequest) (*types.FloatingIPCreateResult, error) {
	accID, c, err := clientFor(accountID)
	if err != nil {
		return nil, err
	}

	ipType := strings.ToLower(strings.TrimSpace(req.Type))
	if ipType != "ipv4" && ipType != "ipv6" {
		return nil, fmt.Errorf("type must be ipv4 or ipv6")
	}
	loc := strings.ToLower(strings.TrimSpace(req.Location))
	if loc == "" && req.ServerID == nil {
		return nil, fmt.Errorf("either location or server is required")
	}

	body := hetzner.FloatingIPCreateRequest{
		Type:        ipType,
		Name:        strings.TrimSpace(req.Name),
		Description: strings.TrimSpace(req.Description),
	}
	if req.ServerID != nil && *req.ServerID > 0 {
		body.Server = req.ServerID
	} else {
		body.HomeLocation = loc
	}

	res, err := c.FloatingIPCreate(ctx, body)
	if err != nil {
		return nil, err
	}

	idx, _ := prices(ctx, accID, c)
	serverNames := map[int64]string{}
	if res.FloatingIP.Server != nil {
		if s, err := c.Server(ctx, *res.FloatingIP.Server); err == nil {
			serverNames[s.ID] = s.Name
		}
	}

	out := &types.FloatingIPCreateResult{
		FloatingIP: toFloatingIPItem(res.FloatingIP, serverNames, idx),
	}
	if res.Action != nil {
		a := actionInfo(*res.Action)
		out.Action = &a
	}

	floatingIPCache.del(accID)
	fleetCache.del(accID)
	return out, nil
}

// FloatingIPUpdate updates name and/or description of a Floating IP.
func FloatingIPUpdate(ctx context.Context, accountID string, id int64, req types.FloatingIPUpdateRequest) (*types.FloatingIPItem, error) {
	accID, c, err := clientFor(accountID)
	if err != nil {
		return nil, err
	}

	body := hetzner.FloatingIPUpdateRequest{}
	if req.Name != nil {
		v := strings.TrimSpace(*req.Name)
		body.Name = &v
	}
	if req.Description != nil {
		v := strings.TrimSpace(*req.Description)
		body.Description = &v
	}

	f, err := c.FloatingIPUpdate(ctx, id, body)
	if err != nil {
		return nil, err
	}

	idx, _ := prices(ctx, accID, c)
	serverNames := map[int64]string{}
	if f.Server != nil {
		if s, err := c.Server(ctx, *f.Server); err == nil {
			serverNames[s.ID] = s.Name
		}
	}

	floatingIPCache.del(accID)
	item := toFloatingIPItem(*f, serverNames, idx)
	return &item, nil
}

// FloatingIPDelete deletes a Floating IP.
func FloatingIPDelete(ctx context.Context, accountID string, id int64) error {
	accID, c, err := clientFor(accountID)
	if err != nil {
		return err
	}
	if err := c.FloatingIPDelete(ctx, id); err != nil {
		return err
	}
	floatingIPCache.del(accID)
	fleetCache.del(accID)
	return nil
}

// FloatingIPAction runs one whitelisted Floating IP action (assign, unassign,
// change_dns_ptr, change_protection).
func FloatingIPAction(ctx context.Context, accountID string, id int64, name string, payload map[string]any) (types.ActionInfo, error) {
	if !allowedFloatingIPActions[name] {
		return types.ActionInfo{}, ErrActionNotAllowed
	}
	accID, c, err := clientFor(accountID)
	if err != nil {
		return types.ActionInfo{}, err
	}
	action, err := c.DoFloatingIPAction(ctx, id, name, payload)
	if err != nil {
		return types.ActionInfo{}, err
	}
	floatingIPCache.del(accID)
	fleetCache.del(accID)
	return actionInfo(*action), nil
}
