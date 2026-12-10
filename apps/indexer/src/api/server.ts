import type { Server } from 'bun'
import type { Alerts } from '../alerts'
import { config } from '../config'
import type { PoolSort, SettingsInput } from '../domain/api'
import type { Ingestor } from '../ingest'
import type { Metrics } from '../metrics'
import { isPrivateAddress } from '../net'
import { type Providers, SettingsError } from '../providers'
import { telemetry } from '../telemetry'

const SORTS = new Set<PoolSort>(['new', 'hot', 'progress'])

const json = (data: unknown, status = 200) =>
	new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
	})

// Settings responses carry no CORS header: only same-origin pages (or the Next proxy) read them.
const privateJson = (data: unknown, status = 200) =>
	new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
	})

/**
 * Settings are editable from loopback/private addresses only (a local or self-hosted install,
 * including the local Next proxy) and never when ALLOW_SETTINGS=0. Behind a reverse proxy
 * every hop in x-forwarded-for must be private too. Public deployments must set
 * ALLOW_SETTINGS=0: there the web container reaches the indexer over a private Docker network.
 */
const canEdit = (req: Request, server: Server<undefined>) => {
	if (!config.allowSettings) return false
	const ip = server.requestIP(req)?.address
	if (!ip || !isPrivateAddress(ip)) return false
	const forwarded = req.headers.get('x-forwarded-for')
	return !forwarded || forwarded.split(',').every((hop) => isPrivateAddress(hop))
}

const clampLimit = (value: string | null, fallback: number) =>
	Math.min(Math.max(Number(value) || fallback, 1), 200)

export const startServer = (opts: {
	port: number
	providers: Providers
	components: Record<string, Record<string, number>>
	metrics: Metrics
	ingestor: Ingestor
	alerts: Alerts
}) => {
	const { metrics, ingestor, providers } = opts

	const postSettings = async (req: Request, server: Server<undefined>) => {
		if (!canEdit(req, server)) return privateJson({ error: 'locked' }, 403)
		// JSON-only forces a CORS preflight, which this server never grants: a random website
		// open in the user's browser can't post settings to a local indexer.
		if (!req.headers.get('content-type')?.includes('application/json'))
			return privateJson({ error: 'Expected application/json' }, 415)
		let input: SettingsInput
		try {
			input = (await req.json()) as SettingsInput
			if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error()
		} catch {
			return privateJson({ error: 'Invalid JSON body' }, 400)
		}
		try {
			if (new URL(req.url).searchParams.get('dryRun') === '1')
				return privateJson(await providers.test(input))
			await providers.save(input)
			return privateJson(providers.status(true))
		} catch (error) {
			if (error instanceof SettingsError)
				return privateJson({ error: error.message, field: error.field ?? null }, 400)
			console.error('[settings] save failed:', (error as Error).message)
			return privateJson({ error: 'Could not apply the settings' }, 500)
		}
	}

	return Bun.serve({
		port: opts.port,
		idleTimeout: 0,
		routes: {
			'/api/health': () =>
				json({
					source: providers.mode(),
					sourceStats: providers.sourceStats(),
					components: {
						...opts.components,
						...(providers.blurStats() ? { blur: providers.blurStats() } : {}),
					},
					...ingestor.health,
					lastEventAgeMs: ingestor.health.lastEventAt
						? Date.now() - ingestor.health.lastEventAt
						: null,
					uptimeMs: Date.now() - ingestor.health.startedAt,
				}),
			'/api/stats': () => json(metrics.stats()),
			/** Clock sync for browser-side latency: browsers estimate their offset from this. */
			'/api/time': () => json({ now: Date.now() }),
			'/api/pipeline': () =>
				json(
					telemetry.snapshot(
						providers.mode(),
						providers.blurConnected(),
						providers.pipelineProviders(),
					),
				),
			'/api/settings': {
				GET: (req, server) => privateJson(providers.status(canEdit(req, server))),
				POST: postSettings,
			},
			'/api/alerts': () => json(opts.alerts.state()),
			'/api/pools': (req) => {
				const url = new URL(req.url)
				const sort = url.searchParams.get('sort') as PoolSort
				return json(
					metrics.listPools(
						SORTS.has(sort) ? sort : 'new',
						clampLimit(url.searchParams.get('limit'), 50),
						url.searchParams.get('onlyNew') === '1',
					),
				)
			},
			'/api/graduated': (req) =>
				json(metrics.listGraduated(clampLimit(new URL(req.url).searchParams.get('limit'), 20))),
			'/api/pools/:pool': (req) => {
				const pool = metrics.getPool(req.params.pool)
				return pool ? json(pool) : json({ error: 'not_found' }, 404)
			},
			'/api/stream': (req) => {
				let unsubscribe = () => {}
				const stream = new ReadableStream({
					start(controller) {
						const encoder = new TextEncoder()
						const send = (data: unknown) =>
							controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`))
						send({ type: 'hello', source: providers.mode() })
						const off = ingestor.subscribe(send)
						telemetry.sseClients(1)
						let closed = false
						unsubscribe = () => {
							if (closed) return
							closed = true
							off()
							telemetry.sseClients(-1)
						}
						req.signal.addEventListener('abort', () => unsubscribe())
					},
					cancel() {
						unsubscribe()
					},
				})
				return new Response(stream, {
					headers: {
						'content-type': 'text/event-stream',
						'cache-control': 'no-cache, no-transform',
						'x-accel-buffering': 'no',
						connection: 'keep-alive',
						'access-control-allow-origin': '*',
					},
				})
			},
		},
		fetch: () => json({ error: 'not_found' }, 404),
	})
}
