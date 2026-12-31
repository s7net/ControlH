package services

import "testing"

func TestCloudPath(t *testing.T) {
	for raw, want := range map[string]string{
		"volumes":                          "/volumes",
		"zones/42/rrsets/%40/TXT":          "/zones/42/rrsets/@/TXT",
		"zones/42/rrsets/_dmarc/TXT":       "/zones/42/rrsets/_dmarc/TXT",
		"storage_boxes/1/subaccounts/2":    "/storage_boxes/1/subaccounts/2",
		"servers/1/actions/attach_to_network": "/servers/1/actions/attach_to_network",
	} {
		got, unified, err := cloudPath(raw)
		if err != nil || got != want || unified != (raw[0:3] == "sto") {
			t.Errorf("%s: %q %v %v", raw, got, unified, err)
		}
	}
	for _, raw := range []string{"", "unknown", "volumes/../servers", "volumes/%2e%2e/servers", "volumes/1%2F2", "volumes//1", "volumes/1%3Fa", "volumes/%zz"} {
		if got, _, err := cloudPath(raw); err == nil {
			t.Errorf("%q must be refused, got %q", raw, got)
		}
	}
}
