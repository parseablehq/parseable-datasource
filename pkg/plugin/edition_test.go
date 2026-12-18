package plugin

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
)

func TestIsOSSEdition(t *testing.T) {
	tests := []struct {
		name    string
		status  int
		body    string
		wantOSS bool
	}{
		{name: "enterprise", status: http.StatusOK, body: `{"license":{"plan":"Enterprise"}}`, wantOSS: false},
		{name: "enterprise self hosted", status: http.StatusOK, body: `{"license":{"plan":"EnterpriseSelfHosted"}}`, wantOSS: false},
		{name: "oss", status: http.StatusOK, body: `{"license":{"plan":"OSS"}}`, wantOSS: true},
		{name: "missing plan", status: http.StatusOK, body: `{"license":{}}`, wantOSS: true},
		{name: "unknown plan", status: http.StatusOK, body: `{"license":{"plan":"Cloud"}}`, wantOSS: true},
		{name: "malformed response", status: http.StatusOK, body: `{`, wantOSS: true},
		{name: "server error", status: http.StatusInternalServerError, body: ``, wantOSS: true},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tt.status)
				_, _ = w.Write([]byte(tt.body))
			}))
			defer server.Close()

			datasource := &Datasource{
				settings:   backend.DataSourceInstanceSettings{URL: server.URL},
				httpClient: server.Client(),
			}
			if got := datasource.isOSSEdition(context.Background()); got != tt.wantOSS {
				t.Fatalf("isOSSEdition() = %v, want %v", got, tt.wantOSS)
			}
		})
	}
}

func TestIsOSSEditionCachesResult(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		_, _ = w.Write([]byte(`{"license":{"plan":"Enterprise"}}`))
	}))
	defer server.Close()

	datasource := &Datasource{
		settings:   backend.DataSourceInstanceSettings{URL: server.URL},
		httpClient: server.Client(),
	}
	datasource.isOSSEdition(context.Background())
	datasource.isOSSEdition(context.Background())
	if calls.Load() != 1 {
		t.Fatalf("about endpoint called %d times, want 1", calls.Load())
	}
}

func TestQueryRejectsPromQLOnOSSBeforePrometheusRequest(t *testing.T) {
	var prometheusCalls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/about" {
			_, _ = w.Write([]byte(`{"license":{"plan":"OSS"}}`))
			return
		}
		prometheusCalls.Add(1)
		w.WriteHeader(http.StatusNotFound)
	}))
	defer server.Close()

	datasource := &Datasource{
		settings:   backend.DataSourceInstanceSettings{URL: server.URL},
		httpClient: server.Client(),
	}
	_, err := datasource.query(context.Background(), backend.PluginContext{}, backend.DataQuery{
		JSON:      []byte(`{"queryText":"up","queryLanguage":"promql","stream":"metrics"}`),
		TimeRange: backend.TimeRange{From: time.Now().Add(-time.Hour), To: time.Now()},
	})
	if err == nil || !strings.Contains(err.Error(), "PromQL is unavailable in Parseable OSS") {
		t.Fatalf("query error = %v, want OSS PromQL error", err)
	}
	if prometheusCalls.Load() != 0 {
		t.Fatalf("Prometheus endpoint called %d times, want 0", prometheusCalls.Load())
	}
}

func TestQueryAllowsPromQLOnEnterprise(t *testing.T) {
	var prometheusCalls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/about":
			_, _ = w.Write([]byte(`{"license":{"plan":"Enterprise"}}`))
		case "/prometheus/api/v1/query_range":
			prometheusCalls.Add(1)
			_, _ = w.Write([]byte(`{"status":"success","data":{"resultType":"matrix","result":[]}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	datasource := &Datasource{
		settings:   backend.DataSourceInstanceSettings{URL: server.URL},
		httpClient: server.Client(),
	}
	_, err := datasource.query(context.Background(), backend.PluginContext{}, backend.DataQuery{
		JSON:      []byte(`{"queryText":"up","queryLanguage":"promql","stream":"metrics","range":true,"instant":false}`),
		TimeRange: backend.TimeRange{From: time.Now().Add(-time.Hour), To: time.Now()},
	})
	if err != nil {
		t.Fatalf("Enterprise PromQL query returned error: %v", err)
	}
	if prometheusCalls.Load() != 1 {
		t.Fatalf("Prometheus endpoint called %d times, want 1", prometheusCalls.Load())
	}
}
