export type SourceKind = 'grpc' | 'rpc'

const env = (key: string, fallback?: string) => {
	const value = process.env[key] ?? fallback
	if (value === undefined) throw new Error(`Missing env var ${key}`)
	return value
}

/** Unset and empty both mean "not configured". */
const opt = (key: string) => process.env[key]?.trim() || null

export const PUBLIC_RPC_URL = 'https://api.mainnet-beta.solana.com'

const solamiApiKey = opt('SOLAMI_API_KEY')
const genericGrpcUrl = opt('GRPC_URL')
// Backward compat: before provider-agnostic settings, a Solami key alone meant "Solami gRPC".
const legacySolamiGrpc = !genericGrpcUrl && solamiApiKey !== null

/**
 * Connection values from the environment. These are the defaults the browser settings
 * (persisted in SQLite, see providers.ts) can override on local/self-hosted instances.
 */
export const envConnection = {
	grpcUrl:
		genericGrpcUrl ?? (legacySolamiGrpc ? env('SOLAMI_GRPC_URL', 'https://grpc.solami.dev') : null),
	grpcToken: opt('GRPC_TOKEN') ?? (legacySolamiGrpc ? solamiApiKey : null),
	rpcUrl: opt('RPC_URL'),
	rpcWsUrl: opt('RPC_WS_URL'),
	solamiApiKey,
}

export const config = {
	/** Optional override; by default gRPC runs whenever a gRPC URL is configured. */
	source: (opt('SOURCE') as SourceKind | null) ?? null,
	/** `processed` delivers txs as soon as the validator sees them; `confirmed` waits ~0.5-1 s for votes. */
	grpcCommitment: env('GRPC_COMMITMENT', 'processed') as 'processed' | 'confirmed',
	dataApiUrl: env('SOLAMI_DATA_API_URL', 'https://api.solami.dev'),
	blurWsUrl: env('SOLAMI_BLUR_WS_URL', 'wss://ws.solami.dev/data/subscribe'),
	rpcMaxConcurrency: Number(env('RPC_MAX_CONCURRENCY', '4')),
	/** 0 locks /api/settings (public deployments); otherwise only loopback/private IPs may edit. */
	allowSettings: env('ALLOW_SETTINGS', '1') !== '0',
	port: Number(env('PORT', '4000')),
	/** Pools idle this long are deleted with their trades; 0 keeps everything. */
	retentionDays: Number(env('RETENTION_DAYS', '14')),
	dbPath: env('DB_PATH', '../../data/radar.sqlite'),
	publicUrl: env('PUBLIC_URL', 'https://pep3marquez.com/dbc-radar').replace(/\/+$/, ''),
	alerts: {
		webhookUrl: process.env.ALERT_WEBHOOK_URL || null,
		webhookSecret: process.env.ALERT_WEBHOOK_SECRET || null,
		telegramToken: process.env.TELEGRAM_BOT_TOKEN || null,
		/** Optional fixed destination (e.g. a channel) that receives every site-wide alert. */
		telegramChatId: process.env.TELEGRAM_CHAT_ID || null,
		/** Long-poll getUpdates for subscriber commands. Only one process per bot may poll. */
		telegramPolling: env('TELEGRAM_POLLING', '1') !== '0',
		/** 0 (or anything outside 0..1) disables the curve rule. */
		curveThreshold: Number(env('ALERT_CURVE_THRESHOLD', '0.8')),
		graduations: env('ALERT_GRADUATIONS', '1') !== '0',
		/** Empty or 'none' disables the risk rule. */
		flags: env('ALERT_FLAGS', 'creator_sold')
			.split(',')
			.map((f) => f.trim())
			.filter((f) => f && f !== 'none'),
		skipFastGraduationsMs: Number(env('ALERT_SKIP_FAST_GRADUATIONS_MS', '60000')),
	},
}
