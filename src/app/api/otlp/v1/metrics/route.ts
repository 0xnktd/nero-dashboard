import { NextRequest, NextResponse } from "next/server";
import { insertMetrics, MetricRow } from "@/lib/clickhouse";

interface OTLPMetricData {
  resourceMetrics?: Array<{
    resource?: {
      attributes?: Array<{ key: string; value: { stringValue?: string } }>;
    };
    scopeMetrics?: Array<{
      metrics?: Array<{
        name: string;
        histogram?: {
          dataPoints?: Array<{
            timeUnixNano: string;
            sum?: number;
            count?: string;
            bucketCounts?: string[];
            explicitBounds?: number[];
            attributes?: Array<{
              key: string;
              value: { stringValue?: string };
            }>;
          }>;
        };
        sum?: {
          dataPoints?: Array<{
            timeUnixNano: string;
            asInt?: string;
            asDouble?: number;
            attributes?: Array<{
              key: string;
              value: { stringValue?: string };
            }>;
          }>;
        };
        gauge?: {
          dataPoints?: Array<{
            timeUnixNano: string;
            asInt?: string;
            asDouble?: number;
            attributes?: Array<{
              key: string;
              value: { stringValue?: string };
            }>;
          }>;
        };
      }>;
    }>;
  }>;
}

function attributesToRecord(
  attrs?: Array<{ key: string; value: { stringValue?: string } }>
): Record<string, string> {
  if (!attrs) return {};
  const result: Record<string, string> = {};
  for (const attr of attrs) {
    if (attr.value.stringValue !== undefined) {
      result[attr.key] = attr.value.stringValue;
    }
  }
  return result;
}

function extractSessionId(attributes: Record<string, string>): string {
  return attributes["session.id"] ?? "unknown";
}

export async function POST(request: NextRequest) {
  // Validate API key
  const apiKey = request.headers.get("x-api-key");
  if (!apiKey) {
    return NextResponse.json({ error: "Missing API key" }, { status: 401 });
  }

  // TODO: Validate API key against database

  try {
    const contentType = request.headers.get("content-type") ?? "";

    let data: OTLPMetricData;

    if (contentType.includes("application/json")) {
      data = await request.json();
    } else if (contentType.includes("application/x-protobuf")) {
      // For protobuf, we'd need to decode using @opentelemetry/otlp-transformer
      // For MVP, we'll require JSON format
      return NextResponse.json(
        { error: "Protobuf not supported yet, use application/json" },
        { status: 415 }
      );
    } else {
      return NextResponse.json(
        { error: "Unsupported content type" },
        { status: 415 }
      );
    }

    const metricsToInsert: MetricRow[] = [];

    for (const resourceMetric of data.resourceMetrics ?? []) {
      const resourceAttrs = attributesToRecord(
        resourceMetric.resource?.attributes
      );

      for (const scopeMetric of resourceMetric.scopeMetrics ?? []) {
        for (const metric of scopeMetric.metrics ?? []) {
          // Handle histograms (latency metrics)
          if (metric.histogram?.dataPoints) {
            for (const dp of metric.histogram.dataPoints) {
              const attrs = attributesToRecord(dp.attributes);
              const sessionId = extractSessionId(attrs);
              const timestamp = new Date(
                Number(BigInt(dp.timeUnixNano) / BigInt(1_000_000))
              );

              // Store the sum/count for histogram (we can compute averages later)
              if (dp.sum !== undefined && dp.count !== undefined) {
                metricsToInsert.push({
                  timestamp,
                  name: metric.name,
                  value: dp.sum / Number(dp.count), // Average value
                  session_id: sessionId,
                  attributes: attrs,
                  resource_attributes: resourceAttrs,
                });
              }
            }
          }

          // Handle sums (counters)
          if (metric.sum?.dataPoints) {
            for (const dp of metric.sum.dataPoints) {
              const attrs = attributesToRecord(dp.attributes);
              const sessionId = extractSessionId(attrs);
              const timestamp = new Date(
                Number(BigInt(dp.timeUnixNano) / BigInt(1_000_000))
              );
              const value = dp.asDouble ?? Number(dp.asInt ?? 0);

              metricsToInsert.push({
                timestamp,
                name: metric.name,
                value,
                session_id: sessionId,
                attributes: attrs,
                resource_attributes: resourceAttrs,
              });
            }
          }

          // Handle gauges
          if (metric.gauge?.dataPoints) {
            for (const dp of metric.gauge.dataPoints) {
              const attrs = attributesToRecord(dp.attributes);
              const sessionId = extractSessionId(attrs);
              const timestamp = new Date(
                Number(BigInt(dp.timeUnixNano) / BigInt(1_000_000))
              );
              const value = dp.asDouble ?? Number(dp.asInt ?? 0);

              metricsToInsert.push({
                timestamp,
                name: metric.name,
                value,
                session_id: sessionId,
                attributes: attrs,
                resource_attributes: resourceAttrs,
              });
            }
          }
        }
      }
    }

    // Insert into ClickHouse
    await insertMetrics(metricsToInsert);

    return NextResponse.json({
      partialSuccess: {},
    });
  } catch (error) {
    console.error("Error processing OTLP metrics:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
