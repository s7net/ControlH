package services

import (
	"context"

	"hector/backend/accounts"
	"hector/backend/config"
	"hector/backend/hetzner"
	"hector/backend/types"
)

func toAccountInfo(a accounts.Account) types.AccountInfo {
	redactedProxy := ""
	if a.Proxy != "" {
		redactedProxy = config.RedactProxy(a.Proxy)
	}
	return types.AccountInfo{
		ID:         a.ID,
		Name:       a.Name,
		TokenHint:  accounts.TokenHint(a.Token),
		Proxy:      redactedProxy,
		HasProxy:   a.Proxy != "",
		Note:       a.Note,
		InvoiceDay: a.InvoiceDay,
		InvoicePaid: a.InvoicePaid,
		S3KeyHint:  s3Hint(a),
		CreatedAt:  a.CreatedAt,
	}
}

// Accounts lists all configured Hetzner accounts (with masked tokens).
func Accounts() []types.AccountInfo {
	if accountStore == nil {
		return []types.AccountInfo{}
	}
	raw := accountStore.List()
	out := make([]types.AccountInfo, 0, len(raw))
	for _, a := range raw {
		out = append(out, toAccountInfo(a))
	}
	return out
}

// AccountAdd validates and saves a new Hetzner account.
func AccountAdd(ctx context.Context, req types.AccountCreateRequest) (types.AccountInfo, error) {
	acc, err := accountStore.Add(ctx, req.Name, req.Token, req.Proxy, req.Note, req.InvoiceDay)
	if err != nil {
		return types.AccountInfo{}, err
	}
	return toAccountInfo(acc), nil
}

// AccountUpdate updates an existing account; what the request leaves out stays.
func AccountUpdate(ctx context.Context, id string, req types.AccountUpdateRequest) (types.AccountInfo, error) {
	proxyVal := ""
	updateProxy := false
	if req.Proxy != nil {
		proxyVal = *req.Proxy
		updateProxy = true
	}
	acc, err := accountStore.Update(ctx, id, req.Name, req.Token, proxyVal, updateProxy, req.Note, req.InvoiceDay, req.InvoicePaid)
	if err != nil {
		return types.AccountInfo{}, err
	}
	invalidateAccountCaches(id)
	if req.Token != "" { // maybe another Hetzner project
		rememberFleet(id, nil)
	}
	return toAccountInfo(acc), nil
}

// AccountDelete removes an account and drops its caches.
func AccountDelete(id string) error {
	if err := accountStore.Delete(id); err != nil {
		return err
	}
	invalidateAccountCaches(id)
	rememberFleet(id, nil)
	return nil
}

// AccountProbe tests connectivity and token validity for an account.
func AccountProbe(ctx context.Context, id string) (types.AccountProbe, error) {
	r, err := accountStore.Probe(ctx, id)
	return toProbe(r), err
}

// AccountTry tests what is typed into the project form, before it is saved.
func AccountTry(ctx context.Context, req types.AccountTryRequest) (types.AccountProbe, error) {
	r, err := accountStore.Try(ctx, req.ID, req.Token, req.Proxy)
	return toProbe(r), err
}

func toProbe(r hetzner.ProbeReport) types.AccountProbe {
	out := types.AccountProbe{
		OK:        r.TokenValid,
		Status:    r.APIStatus,
		LatencyMs: r.APITime.Milliseconds(),
		Proxy:     r.Proxy,
		ExitIP:    r.ExitIP,
	}
	switch {
	case r.ProxyErr != nil:
		out.Error = r.ProxyErr.Error()
	case r.APIErr != nil:
		out.Error = r.APIErr.Error()
	case r.APIStatus == 407:
		out.Error = "proxy rejected credentials (HTTP 407)"
	case r.APIStatus == 401:
		out.Error = "Hetzner rejected the API token (HTTP 401)"
	case r.APIStatus >= 400:
		out.Error = "Hetzner API returned an error"
	}
	return out
}
