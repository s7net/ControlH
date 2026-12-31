package services

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"hector/backend/hetzner"
	"hector/backend/types"
)

// ErrActionNotAllowed guards the action pass-through: the frontend can only
// call the Hetzner actions this panel actually exposes.
var ErrActionNotAllowed = errors.New("action not allowed")

var allowedActions = map[string]bool{
	"poweron":           true,
	"poweroff":          true,
	"shutdown":          true,
	"reboot":            true,
	"reset":             true,
	"rebuild":           true,
	"enable_rescue":     true,
	"disable_rescue":    true,
	"reset_password":    true,
	"attach_iso":        true,
	"detach_iso":        true,
	"change_dns_ptr":    true,
	"enable_backup":     true,
	"disable_backup":    true,
	"create_image":      true,
	"change_protection": true,
	"change_type":       true,
}

// Server returns the full detail view of one server.
func Server(ctx context.Context, accountID string, id int64) (*types.ServerDetail, error) {
	accID, c, err := clientFor(accountID)
	if err != nil {
		return nil, err
	}
	s, err := c.Server(ctx, id)
	if err != nil {
		return nil, err
	}

	idx, _ := prices(ctx, accID, c)

	detail := &types.ServerDetail{
		FleetItem:  toFleetItem(*s, idx, hetzner.Action{}, nil),
		Datacenter: datacenterName(*s),
	}
	extras := serverExtras(ctx, accID, c, *s)
	detail.RDNS = extras.RDNS
	detail.Actions = extras.Actions
	detail.ActionsTotal = extras.ActionsTotal
	detail.OnSince = extras.OnSince
	detail.Busy = extras.Item.Busy

	// CPU sparkline for the overview section; failures degrade to no chart.
	if s.Status == "running" {
		now := time.Now().UTC()
		if m, err := c.ServerMetrics(ctx, id, []string{"cpu"}, now.Add(-time.Hour), now, 300); err == nil {
			if vals := series(m, "cpu"); len(vals) > 0 {
				// Hetzner sums CPU across cores (a 12-core box can report 175%);
				// divide here too, so the first paint from this payload matches
				// the polled metrics charts instead of flashing tall-then-short.
				if s.ServerType.Cores > 0 {
					vals = scale(vals, 1/float64(s.ServerType.Cores))
				}
				detail.CPU = &types.CPUInfo{Now: vals[len(vals)-1], Series: vals}
			}
		}
	}

	rememberServer(accID, id, &detail.FleetItem)
	return detail, nil
}

// serverExtras collects the detail-only parts of a server: rDNS rows,
// recent actions, the "on for" clock and a fresh base item. Shared by the
// detail view and the metrics extras so the two can never disagree.
func serverExtras(ctx context.Context, accountID string, c *hetzner.Client, s hetzner.Server) *types.MetricsExtras {
	idx, _ := prices(ctx, accountID, c)
	x := &types.MetricsExtras{Item: toFleetItem(s, idx, hetzner.Action{}, nil)}

	if s.PublicNet.IPv4 != nil {
		dnsPtr := ""
		if s.PublicNet.IPv4.DNSPtr != nil {
			dnsPtr = *s.PublicNet.IPv4.DNSPtr
		}
		x.RDNS = append(x.RDNS, types.RDNSRow{Family: "IPv4", IP: s.PublicNet.IPv4.IP, DNSPtr: dnsPtr})
	}
	if s.PublicNet.IPv6 != nil {
		for _, entry := range s.PublicNet.IPv6.DNSPtr {
			x.RDNS = append(x.RDNS, types.RDNSRow{Family: "IPv6", IP: entry.IP, DNSPtr: entry.DNSPtr})
		}
	}
	// IPv6 without any PTR rows still deserves an editable row.
	if s.PublicNet.IPv6 != nil && len(s.PublicNet.IPv6.DNSPtr) == 0 {
		x.RDNS = append(x.RDNS, types.RDNSRow{Family: "IPv6", IP: strings.Split(s.PublicNet.IPv6.IP, "/")[0]})
	}

	// Lifecycle: recent actions + the "on for" clock. "On for" is the time
	// since the last action that started the server; reboots from inside
	// the guest OS are invisible to the API (foundations: no uptime lie).
	if actions, total, err := c.ServerActions(ctx, s.ID, 12); err == nil {
		x.ActionsTotal = total
		for _, a := range actions {
			x.Actions = append(x.Actions, actionInfo(a))
			if x.OnSince == nil && a.Status == "success" {
				switch a.Command {
				case "start_server", "reboot_server", "reset_server", "create_server":
					at := a.Started
					if a.Finished != nil {
						at = *a.Finished
					}
					x.OnSince = &at
				}
			}
			if x.Item.Busy == nil && a.Status == "running" {
				x.Item.Busy = &types.Busy{Command: a.Command, Progress: a.Progress}
			}
		}
	}
	return x
}

// ServerRename renames a server (PUT /servers/{id}).
func ServerRename(ctx context.Context, accountID string, id int64, name string) (*types.ServerDetail, error) {
	accID, c, err := clientFor(accountID)
	if err != nil {
		return nil, err
	}
	if _, err := c.ServerUpdate(ctx, id, name); err != nil {
		return nil, err
	}
	fleetCache.del(accID)
	return Server(ctx, accID, id)
}

// ServerDelete deletes a server and returns the delete action.
func ServerDelete(ctx context.Context, accountID string, id int64) (types.ActionInfo, error) {
	accID, c, err := clientFor(accountID)
	if err != nil {
		return types.ActionInfo{}, err
	}
	action, err := c.ServerDelete(ctx, id)
	if err != nil {
		return types.ActionInfo{}, err
	}
	fleetCache.del(accID)
	rememberServer(accID, id, nil)
	return actionInfo(*action), nil
}

// ActionResult is what every action endpoint returns. Most actions leave
// RootPassword empty.
type ActionResult struct {
	Action       types.ActionInfo `json:"action"`
	RootPassword string           `json:"rootPassword"`
}

// ServerAction runs one whitelisted server action with an optional payload.
func ServerAction(ctx context.Context, accountID string, id int64, name string, payload map[string]any) (*ActionResult, error) {
	if !allowedActions[name] {
		return nil, ErrActionNotAllowed
	}
	accID, c, err := clientFor(accountID)
	if err != nil {
		return nil, err
	}

	res, err := c.DoServerAction(ctx, id, name, payload)
	if err != nil {
		return nil, err
	}

	out := &ActionResult{Action: actionInfo(res.Action)}
	if res.RootPassword != nil {
		out.RootPassword = *res.RootPassword
	}
	fleetCache.del(accID)
	return out, nil
}

// Action returns the current state of one Hetzner action (toast polling).
func Action(ctx context.Context, accountID string, id int64) (types.ActionInfo, error) {
	_, c, err := clientFor(accountID)
	if err != nil {
		return types.ActionInfo{}, err
	}
	a, err := c.Action(ctx, id)
	if err != nil {
		return types.ActionInfo{}, err
	}
	return actionInfo(*a), nil
}

// Snapshots counts the snapshots bound to one server (delete confirmation).
func Snapshots(ctx context.Context, accountID string, id int64) (types.SnapshotsInfo, error) {
	_, c, err := clientFor(accountID)
	if err != nil {
		return types.SnapshotsInfo{}, err
	}
	images, err := c.Images(ctx, "snapshot")
	if err != nil {
		return types.SnapshotsInfo{}, err
	}
	var info types.SnapshotsInfo
	for _, img := range images {
		if img.BoundTo == nil || *img.BoundTo != id {
			continue
		}
		info.Count++
		if img.ImageSize != nil {
			info.SizeGB += int(*img.ImageSize)
		}
	}
	return info, nil
}

// ServerCreate provisions a server. The root password (present when no SSH
// key applies) is returned once and never stored — the frontend shows it and
// forgets it.
func ServerCreate(ctx context.Context, accountID string, req types.CreateRequest) (*types.CreateResult, error) {
	if req.Name == "" || req.ServerType == "" || req.Image == "" || req.Location == "" {
		return nil, fmt.Errorf("name, type, image and location are required")
	}
	accID, c, err := clientFor(accountID)
	if err != nil {
		return nil, err
	}

	body := hetzner.ServerCreateRequest{
		Name:             req.Name,
		ServerType:       req.ServerType,
		Image:            req.Image,
		Location:         req.Location,
		SSHKeys:          req.SSHKeys,
		UserData:         req.UserData,
		StartAfterCreate: &req.StartAfterCreate,
		Backups:          &req.Backups,
		PublicNet: &hetzner.ServerCreatePublicNet{
			EnableIPv4: req.EnableIPv4,
			EnableIPv6: req.EnableIPv6,
			IPv4:       req.PrimaryIPv4,
			IPv6:       req.PrimaryIPv6,
		},
		Networks:       req.Networks,
		Volumes:        req.Volumes,
		PlacementGroup: req.PlacementGroup,
		Labels:         req.Labels,
	}
	if len(req.Volumes) > 0 {
		automount := true
		body.Automount = &automount
	}
	for _, id := range req.Firewalls {
		body.Firewalls = append(body.Firewalls, hetzner.ServerCreateFirewall{Firewall: id})
	}

	res, err := c.ServerCreate(ctx, body)
	if err != nil {
		return nil, err
	}

	idx, _ := prices(ctx, accID, c)
	out := &types.CreateResult{
		Server: toFleetItem(res.Server, idx, hetzner.Action{}, nil),
		Action: actionInfo(res.Action),
	}
	if res.RootPassword != nil {
		out.RootPassword = *res.RootPassword
	}
	for _, next := range res.NextActions {
		out.NextActions = append(out.NextActions, actionInfo(next))
	}

	fleetCache.del(accID) // the next list fetch must show the new server
	return out, nil
}
