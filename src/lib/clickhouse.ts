import { createClient } from "@clickhouse/client";

export const clickhouse = createClient({
  url: process.env.CLICKHOUSE_URL ?? "http://localhost:8123",
  username: process.env.CLICKHOUSE_USER ?? "default",
  password: process.env.CLICKHOUSE_PASSWORD ?? "",
  database: process.env.CLICKHOUSE_DATABASE ?? "nero",
});

export interface MetricRow {
  timestamp: Date;
  name: string;
  value: number;
  session_id: string;
  attributes: Record<string, string>;
  resource_attributes: Record<string, string>;
}

export async function insertMetrics(metrics: MetricRow[]): Promise<void> {
  if (metrics.length === 0) return;

  await clickhouse.insert({
    table: "otel_metrics",
    values: metrics.map((m) => ({
      timestamp: m.timestamp,
      name: m.name,
      value: m.value,
      session_id: m.session_id,
      attributes: m.attributes,
      resource_attributes: m.resource_attributes,
    })),
    format: "JSONEachRow",
  });
}
