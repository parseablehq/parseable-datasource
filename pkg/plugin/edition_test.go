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
		{name: "route exists", status: http.StatusOK, body: `{"status":"success"}`, wantOSS: false},
		{name: "route exists but request invalid", status: http.StatusBadRequest, body: `{"status":"error"}`, wantOSS: false},
		{name: "route missing", status: http.StatusNotFound, wantOSS: true},
		{name: "OSS web UI fallback", status: http.StatusOK, body: `<!doctype html><html></html>`, wantOSS: true},
		{name: "non-JSON server error", status: http.StatusInternalServerError, body: `server error`, wantOSS: true},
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
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"status":"error"}`))
	}))
	defer server.Close()

	datasource := &Datasource{
		settings:   backend.DataSourceInstanceSettings{URL: server.URL},
		httpClient: server.Client(),
	}
	datasource.isOSSEdition(context.Background())
	datasource.isOSSEdition(context.Background())
	if calls.Load() != 1 {
		t.Fatalf("PromQL endpoint called %d times, want 1", calls.Load())
	}
}

func TestIsOSSEditionRetriesAfterTransportFailure(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"status":"success"}`))
	}))
	client := server.Client()
	server.Close()

	datasource := &Datasource{
		settings:   backend.DataSourceInstanceSettings{URL: server.URL},
		httpClient: client,
	}
	if got := datasource.isOSSEdition(context.Background()); !got {
		t.Fatalf("isOSSEdition() after transport failure = %v, want true", got)
	}

	recovered := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"status":"success"}`))
	}))
	defer recovered.Close()
	datasource.settings.URL = recovered.URL
	datasource.httpClient = recovered.Client()
	if got := datasource.isOSSEdition(context.Background()); got {
		t.Fatalf("isOSSEdition() after recovery = %v, want false", got)
	}
}

func TestQueryRejectsPromQLOnOSSBeforePrometheusRequest(t *testing.T) {
	var prometheusCalls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/prometheus/api/v1/query" {
			w.WriteHeader(http.StatusNotFound)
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
		case "/prometheus/api/v1/query":
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"status":"error"}`))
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
