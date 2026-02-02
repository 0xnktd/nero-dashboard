-- OpenTelemetry Metrics Table
CREATE TABLE IF NOT EXISTS nero.otel_metrics
(
    timestamp DateTime64(3),
    name LowCardinality(String),
    value Float64,
    session_id String,
    attributes Map(String, String),
    resource_attributes Map(String, String)
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (name, session_id, timestamp)
TTL toDateTime(timestamp) + INTERVAL 90 DAY;

-- Sessions materialized view (aggregates metrics per session)
CREATE TABLE IF NOT EXISTS nero.sessions
(
    session_id String,
    first_seen DateTime64(3),
    last_seen DateTime64(3),
    turn_count UInt32,
    interruption_count UInt32,
    avg_llm_latency_ms Float64,
    avg_llm_ttft_ms Float64,
    avg_stt_latency_ms Float64,
    avg_tts_ttfb_ms Float64,
    avg_e2e_latency_ms Float64,
    metadata Map(String, String)
)
ENGINE = ReplacingMergeTree(last_seen)
ORDER BY session_id;

-- Materialized view to populate sessions table
CREATE MATERIALIZED VIEW IF NOT EXISTS nero.sessions_mv TO nero.sessions AS
SELECT
    session_id,
    min(timestamp) AS first_seen,
    max(timestamp) AS last_seen,
    sumIf(toUInt32(value), name = 'voice.turns') AS turn_count,
    sumIf(toUInt32(value), name = 'voice.interruptions') AS interruption_count,
    avgIf(value, name = 'voice.llm.latency') AS avg_llm_latency_ms,
    avgIf(value, name = 'voice.llm.ttft') AS avg_llm_ttft_ms,
    avgIf(value, name = 'voice.stt.latency') AS avg_stt_latency_ms,
    avgIf(value, name = 'voice.tts.ttfb') AS avg_tts_ttfb_ms,
    avgIf(value, name = 'voice.e2e.latency') AS avg_e2e_latency_ms,
    anyLast(mapFilter((k, v) -> startsWith(k, 'session.'), attributes)) AS metadata
FROM nero.otel_metrics
GROUP BY session_id;

-- Index for common queries
ALTER TABLE nero.otel_metrics ADD INDEX idx_session_id session_id TYPE bloom_filter GRANULARITY 4;
