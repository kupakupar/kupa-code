# Product usage data and diagnostics

Kupa Code does **not** send product usage telemetry or relay diagnostics by default. Prompts, responses, file contents, and credentials stay on your machine and go only to the model/agent providers you configure.

## Privacy controls

- **Default off**: No built-in analytics endpoint is configured in Kupa Code releases.
- **Standard opt-out**: Setting `DO_NOT_TRACK=1` or `OTEL_SDK_DISABLED=true` in your environment disables telemetry export across the server and desktop app.
- **Managed policy**: Administrators can enforce `"telemetry": false` in [managed policy](./managed-policy.md#other-capabilities) for servers and desktop apps.

## Export diagnostics to your own OpenTelemetry receiver

If you want local traces, metrics, or logs sent to your own collector, open **Settings → Maintenance → Diagnostics** (per environment), enter OTLP HTTP endpoints (for example `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to verify connectivity.

Standard OpenTelemetry environment variables (`OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT`, `OTEL_EXPORTER_OTLP_PROTOCOL`, and `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`) override saved settings. Saved endpoints in Settings are sent without headers; for a collector that requires auth headers, configure both the endpoint and headers via `OTEL_EXPORTER_OTLP_*` environment variables.
