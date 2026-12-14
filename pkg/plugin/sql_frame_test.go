package plugin

import (
	"testing"

	"github.com/grafana/grafana-plugin-sdk-go/data"
)

func TestAPIMetricsToFieldsUsesFirstNonNilValueForType(t *testing.T) {
	fields := apiMetricsToFields(apiMetrics{
		{"metric_name": "first"},
		{"metric_name": "second", "value": float64(42.5)},
	})

	var valueField *data.Field
	for _, field := range fields {
		if field.Name == "value" {
			valueField = field
			break
		}
	}
	if valueField == nil {
		t.Fatal("value field missing")
	}
	if valueField.Type() != data.FieldTypeNullableFloat64 {
		t.Fatalf("value field type = %s, want %s", valueField.Type(), data.FieldTypeNullableFloat64)
	}
	first, ok := valueField.At(0).(*float64)
	if !ok || first != nil {
		t.Fatalf("first value = %v, want nil *float64", valueField.At(0))
	}
	if got := valueField.At(1); got == nil || *got.(*float64) != 42.5 {
		t.Fatalf("second value = %v, want 42.5", got)
	}
}
