import { probeDas, rpcCall } from './chain/rpc'
import { config, envConnection, PUBLIC_RPC_URL } from './config'
import type {
	ConnectionStatus,
	Pipeline,
	SettingsCheck,
	SettingsInput,
	SettingsTestResult,
	SourceMode,
} from './domain/api'
import type { EnrichBackend } from './enrich'
import { hint, hostOf, maskUrl, redact } from './net'
import { dataApi } from './solami/data-api'
import { type BlurMessage, createBlurStream } from './sources/blur'
import { createRpcSource } from './sources/rpc'
import type { TxHandler, TxSource } from './sources/types'
import { buildRequest, createYellowstoneSource, openStream } from './sources/yellowstone'
import type { Db } from './store/db'
import { telemetry } from './telemetry'

const SOURCE_FIELDS = ['grpcUrl', 'grpcToken', 'rpcUrl', 'rpcWsUrl'] as const
const FIELDS = [...SOURCE_FIELDS, 'solamiApiKey'] as const
type Field = (typeof FIELDS)[number]
type Values = Record<Field, string | null>
// Marker row: once the browser has saved any source field, the browser's set replaces the env's
// as a whole. Mixing them could send an env token to an endpoint typed in the browser, and would
// make an env gRPC endpoint impossible to switch off from the UI.
const OWNS_SOURCE = 'sourceFromBrowser'

const GRPC_CHECK_MS = 10_000
const SOLAMI_RECHECK_MS = 10 * 60_000
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

type Effective = Values & { rpcUrl: string; mode: SourceMode; ownsSource: boolean }

export class SettingsError extends Error {
	constructor(
		message: string,
		readonly field?: Field,
	) {
		super(message)
	}
}

const isPublicRpc = (url: string) => hostOf(url) === hostOf(PUBLIC_RPC_URL)

/** Same derivation web3.js uses when no wsEndpoint is given. */
const deriveWsUrl = (rpcUrl: string) => {
	const url = new URL(rpcUrl)
	url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
	if (url.port) url.port = String(Number(url.port) + 1)
	return url.toString()
}

const resolve = (saved: Partial<Values>, ownsSource: boolean): Effective => {
	const source = ownsSource
		? {
				grpcUrl: saved.grpcUrl ?? null,
				grpcToken: saved.grpcToken ?? null,
				rpcUrl: saved.rpcUrl ?? null,
				rpcWsUrl: saved.rpcWsUrl ?? null,
			}
		: {
				grpcUrl: envConnection.grpcUrl,
				grpcToken: envConnection.grpcToken,
				rpcUrl: envConnection.rpcUrl,
				rpcWsUrl: envConnection.rpcWsUrl,
			}
	const rpcUrl = source.rpcUrl ?? PUBLIC_RPC_URL
	let grpc = source.grpcUrl !== null
	// SOURCE only steers the env setup; a browser-chosen gRPC endpoint is meant to be used.
	if (!ownsSource && config.source === 'rpc') grpc = false
	return {
		...source,
		rpcUrl,
		solamiApiKey: saved.solamiApiKey ?? envConnection.solamiApiKey,
		mode: grpc ? 'grpc' : isPublicRpc(rpcUrl) ? 'public-rpc' : 'rpc',
		ownsSource,
	}
}

const checkUrl = (field: Field, value: string | null, protocols: string[]) => {
	if (value === null) return
	let url: URL
	try {
		url = new URL(value)
	} catch {
		throw new SettingsError('Not a valid URL', field)
	}
	if (!protocols.includes(url.protocol))
		throw new SettingsError(`Must start with ${protocols.map((p) => `${p}//`).join(' or ')}`, field)
}

const timed = async (task: () => Promise<string | null>, secrets: (string | null)[]) => {
	const startedAt = performance.now()
	try {
		const note = await task()
		return { ok: true, ms: Math.round(performance.now() - startedAt), error: note }
	} catch (error) {
		return { ok: false, ms: null, error: redact((error as Error).message, secrets) }
	}
}

const checkRpc = (url: string) =>
	timed(async () => {
		const slot = await rpcCall<unknown>(url, 'getSlot', [], 8_000)
		if (typeof slot !== 'number') throw new Error('getSlot returned no slot')
		return null
	}, [url])

/** Connects, subscribes to slots only (cheap) and waits for any update. */
const checkGrpc = (url: string, token: string | null) =>
	timed(async () => {
		const opts = { url, token, commitment: config.grpcCommitment }
		const stream = await openStream(opts, buildRequest(opts.commitment, undefined, false))
		try {
			const gotData = await new Promise<boolean>((resolve, reject) => {
				const timer = setTimeout(() => resolve(false), GRPC_CHECK_MS)
				stream.once('data', () => {
					clearTimeout(timer)
					resolve(true)
				})
				stream.once('error', (error) => {
					clearTimeout(timer)
					reject(error)
				})
			})
			return gotData ? null : `Connected, but no updates within ${GRPC_CHECK_MS / 1000} s`
		} finally {
			stream.destroy()
		}
	}, [url, token])

const checkSolami = (key: string) =>
	timed(async () => {
		await dataApi.metadata(key, [USDC])
		return null
	}, [key])

const looksLikeAuth = (error: string | null) =>
	/unauth|permission|forbidden|401|403|token|api.?key/i.test(error ?? '')

/**
 * Owns the runtime connection setup: effective settings (browser-saved > env > default), the
 * running transaction source, the Blur stream, and what enrichment should call. Saving settings
 * validates first and hot-swaps; a failed validation leaves the running setup untouched.
 */
export const createProviders = (db: Db) => {
	const loadSaved = () => {
		const rows = db
			.query<{ key: string; value: string; updated_at: number }, []>('SELECT * FROM settings')
			.all()
		const values: Partial<Values> = {}
		for (const row of rows)
			if ((FIELDS as readonly string[]).includes(row.key)) values[row.key as Field] = row.value
		return {
			values,
			ownsSource: rows.some((r) => r.key === OWNS_SOURCE),
			updatedAt: rows.length ? Math.max(...rows.map((r) => r.updated_at)) : null,
		}
	}

	let saved = loadSaved()
	let eff = resolve(saved.values, saved.ownsSource)
	let activeMode: SourceMode = eff.mode
	let source: TxSource | null = null
	let blur: ReturnType<typeof createBlurStream> | null = null
	let blurKey: string | null = null
	let lastError: string | null = null
	let das = false
	let dasProbedFor: string | null = null
	let solamiReachable: boolean | null = null
	let solamiTimer: ReturnType<typeof setInterval> | undefined
	let handlers: { onTx: TxHandler; onBlur: (message: BlurMessage) => void } | null = null
	// Saves are serialized so two quick POSTs can't interleave a teardown with a start.
	let lock: Promise<unknown> = Promise.resolve()
	const serialized = <T>(task: () => Promise<T>) => {
		const next = lock.then(task, task)
		lock = next.catch(() => {})
		return next
	}

	const secrets = () => [eff.grpcToken, eff.solamiApiKey, eff.grpcUrl, eff.rpcUrl, eff.rpcWsUrl]
	const solamiActive = () => Boolean(eff.solamiApiKey) && solamiReachable !== false

	const syncBlur = () => {
		const key = solamiActive() ? eff.solamiApiKey : null
		if (key === blurKey) return
		blur?.stop()
		blur = null
		blurKey = key
		if (key && handlers) {
			blur = createBlurStream(key, handlers.onBlur)
			blur.start()
		}
	}

	const refreshSolami = async () => {
		const key = eff.solamiApiKey
		if (!key) {
			solamiReachable = null
		} else {
			const check = await checkSolami(key)
			if (key !== eff.solamiApiKey) return
			solamiReachable = check.ok
			if (!check.ok) console.warn(`[providers] Solami unreachable, using RPC only: ${check.error}`)
		}
		syncBlur()
	}

	const startSource = async () => {
		if (!handlers) return
		const rpcSource = () =>
			createRpcSource({
				rpcUrl: eff.rpcUrl,
				wsUrl: eff.rpcWsUrl,
				maxConcurrency: config.rpcMaxConcurrency,
			})
		const rpcMode: SourceMode = isPublicRpc(eff.rpcUrl) ? 'public-rpc' : 'rpc'
		let next: TxSource
		if (eff.mode === 'grpc' && eff.grpcUrl) {
			next = createYellowstoneSource({
				url: eff.grpcUrl,
				token: eff.grpcToken,
				commitment: config.grpcCommitment,
			})
			try {
				await next.start(handlers.onTx)
				source = next
				activeMode = 'grpc'
				lastError = null
				return
			} catch (error) {
				lastError = `gRPC: ${redact((error as Error).message, secrets())}`
				console.error(`[providers] ${lastError}; falling back to RPC`)
			}
		}
		next = rpcSource()
		await next.start(handlers.onTx)
		source = next
		activeMode = rpcMode
		if (eff.mode !== 'grpc') lastError = null
		if (rpcMode === 'public-rpc')
			console.warn('[providers] using the public Solana RPC: rate limited, expect gaps')
	}

	const apply = async (next: Effective) => {
		await source?.stop()
		source = null
		const keyChanged = next.solamiApiKey !== eff.solamiApiKey
		eff = next
		if (dasProbedFor !== eff.rpcUrl) {
			das = await probeDas(eff.rpcUrl)
			dasProbedFor = eff.rpcUrl
		}
		await startSource()
		if (keyChanged) solamiReachable = null
		await refreshSolami()
	}

	/** Candidate saved values after applying `input` (see SettingsInput for the semantics). */
	const merge = (input: SettingsInput) => {
		const base = input.reset ? { values: {}, ownsSource: false } : saved
		const touchesSource = SOURCE_FIELDS.some((f) => input[f] !== undefined)
		const current = resolve(base.values, base.ownsSource)
		const values: Partial<Values> = { ...base.values }
		if (touchesSource && !base.ownsSource)
			for (const f of SOURCE_FIELDS) if (current[f] !== null) values[f] = current[f] as string
		for (const f of FIELDS) {
			const raw = input[f]
			if (raw === undefined) continue
			if (raw !== null && typeof raw !== 'string') throw new SettingsError('Must be a string', f)
			const value = raw?.trim() || null
			if (value === null) delete values[f]
			else values[f] = value
		}
		// A token or WS URL belongs to its endpoint: don't carry it over to a different host.
		if (input.grpcUrl !== undefined && input.grpcToken === undefined) {
			if (hostOf(values.grpcUrl ?? null) !== hostOf(current.grpcUrl)) delete values.grpcToken
		}
		if (input.rpcUrl !== undefined && input.rpcWsUrl === undefined) {
			if (hostOf(values.rpcUrl ?? null) !== hostOf(current.rpcUrl)) delete values.rpcWsUrl
		}
		const ownsSource = base.ownsSource || touchesSource
		const next = resolve(values, ownsSource)
		checkUrl('grpcUrl', next.grpcUrl, ['https:', 'http:'])
		checkUrl('rpcUrl', next.rpcUrl, ['https:', 'http:'])
		checkUrl('rpcWsUrl', next.rpcWsUrl, ['wss:', 'ws:'])
		return { values, ownsSource, next }
	}

	const runChecks = async (next: Effective): Promise<SettingsTestResult> => {
		const [grpc, rpc, solami] = await Promise.all([
			next.grpcUrl ? checkGrpc(next.grpcUrl, next.grpcToken) : null,
			checkRpc(next.rpcUrl),
			next.solamiApiKey ? checkSolami(next.solamiApiKey) : null,
		])
		return { grpc, rpc, solami }
	}

	const persist = (values: Partial<Values>, ownsSource: boolean) => {
		const now = Date.now()
		const insert = db.query('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)')
		db.transaction(() => {
			db.run('DELETE FROM settings')
			for (const f of FIELDS) {
				const value = values[f]
				if (value) insert.run(f, value, now)
			}
			if (ownsSource) insert.run(OWNS_SOURCE, '1', now)
		})()
		saved = loadSaved()
	}

	const fail = (check: SettingsCheck | null, field: Field) => {
		if (check && !check.ok) throw new SettingsError(check.error ?? 'Check failed', field)
	}

	return {
		async start(next: NonNullable<typeof handlers>) {
			handlers = next
			if (saved.ownsSource || saved.values.solamiApiKey)
				console.log('[providers] using connection settings saved from the browser')
			await serialized(() => apply(eff))
			solamiTimer = setInterval(() => {
				if (eff.solamiApiKey && solamiReachable === false) refreshSolami()
			}, SOLAMI_RECHECK_MS)
		},
		async stop() {
			clearInterval(solamiTimer)
			handlers = null
			await source?.stop()
			blur?.stop()
		},

		/** Validates without saving. */
		async test(input: SettingsInput): Promise<SettingsTestResult> {
			return runChecks(merge(input).next)
		},

		/** Validates, persists and hot-swaps. Throws SettingsError (nothing changes) on failure. */
		save(input: SettingsInput) {
			return serialized(async () => {
				const { values, ownsSource, next } = merge(input)
				const checks = await runChecks(next)
				if (next.mode === 'grpc')
					fail(checks.grpc, looksLikeAuth(checks.grpc?.error ?? null) ? 'grpcToken' : 'grpcUrl')
				if (next.mode !== 'grpc' || input.rpcUrl) fail(checks.rpc, 'rpcUrl')
				if (input.solamiApiKey) fail(checks.solami, 'solamiApiKey')
				persist(values, ownsSource)
				console.log(`[providers] settings saved, switching to ${next.mode}`)
				await apply(next)
				return checks
			})
		},

		mode: () => activeMode,
		sourceStats: () => source?.stats,
		blurStats: () => blur?.stats,
		blurConnected: () => blur?.stats.connected === 1,

		enrichBackend: (): EnrichBackend => ({
			rpcUrl: eff.rpcUrl,
			publicRpc: isPublicRpc(eff.rpcUrl),
			das,
			solamiKey: solamiActive() ? eff.solamiApiKey : null,
		}),
		rpcUrl: () => eff.rpcUrl,

		pipelineProviders: (): Pipeline['providers'] => ({
			grpc: activeMode === 'grpc' ? hostOf(eff.grpcUrl) : null,
			rpc: hostOf(eff.rpcUrl) ?? '',
			solami: solamiActive(),
		}),

		status(editable: boolean): ConnectionStatus {
			const solami = solamiActive()
			const anyEnv = Object.values(envConnection).some(Boolean)
			return {
				editable,
				mode: activeMode,
				connected: source !== null && telemetry.grpc.connectedAt > 0,
				origin:
					saved.ownsSource || saved.values.solamiApiKey ? 'browser' : anyEnv ? 'env' : 'default',
				grpc: {
					url: eff.grpcUrl ? maskUrl(eff.grpcUrl) : null,
					hasToken: Boolean(eff.grpcToken),
					tokenHint: hint(eff.grpcToken),
				},
				rpc: {
					url: maskUrl(eff.rpcUrl),
					wsUrl: maskUrl(eff.rpcWsUrl ?? deriveWsUrl(eff.rpcUrl)),
					isPublic: isPublicRpc(eff.rpcUrl),
					das,
				},
				solami: {
					hasKey: Boolean(eff.solamiApiKey),
					keyHint: hint(eff.solamiApiKey),
					reachable: solamiReachable,
				},
				enrichment: {
					metadata: solami ? 'solami' : das ? 'das' : 'onchain',
					holders: solami ? 'solami' : 'rpc',
					market: solami ? 'solami' : 'off',
				},
				lastError,
				updatedAt: saved.updatedAt,
			}
		},
	}
}

export type Providers = ReturnType<typeof createProviders>
