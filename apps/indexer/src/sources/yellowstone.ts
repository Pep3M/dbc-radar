import Client, {
	CommitmentLevel,
	type SubscribeRequest,
	type SubscribeUpdate,
	type SubscribeUpdateTransaction,
} from '@triton-one/yellowstone-grpc'
import bs58 from 'bs58'
import { DBC_PROGRAM_ID } from '../decoder/dbc'
import type { RawTx } from '../domain/types'
import { redact } from '../net'
import { telemetry } from '../telemetry'
import type { TxSource } from './types'

const PING_INTERVAL_MS = 15_000
const MAX_BACKOFF_MS = 30_000
// connect/subscribe can hang forever (e.g. while the server still holds a previous stream);
// slot updates arrive every ~400 ms, so this much silence means the stream is dead.
const CONNECT_TIMEOUT_MS = 20_000
const STALL_TIMEOUT_MS = 30_000

export type GrpcOptions = {
	url: string
	token: string | null
	commitment: 'processed' | 'confirmed'
}

/** If the timeout wins, `onLate` disposes of whatever the promise resolves to later. */
const withTimeout = <T>(promise: Promise<T>, ms: number, what: string, onLate?: (v: T) => void) => {
	let timer: ReturnType<typeof setTimeout> | undefined
	let timedOut = false
	if (onLate) promise.then((v) => timedOut && onLate(v)).catch(() => {})
	return Promise.race([
		promise,
		new Promise<never>((_, reject) => {
			timer = setTimeout(() => {
				timedOut = true
				reject(new Error(`${what} timed out after ${ms}ms`))
			}, ms)
		}),
	]).finally(() => clearTimeout(timer))
}

/** Opens a subscription; the caller owns (and must destroy) the stream. */
export const openStream = async (opts: GrpcOptions, request: SubscribeRequest) => {
	const client = new Client(opts.url, opts.token || undefined, undefined)
	await withTimeout(client.connect(), CONNECT_TIMEOUT_MS, 'connect')
	return withTimeout(client.subscribe(request), CONNECT_TIMEOUT_MS, 'subscribe', (s) => s.destroy())
}

export const buildRequest = (
	commitment: GrpcOptions['commitment'],
	fromSlot?: number,
	withTransactions = true,
): SubscribeRequest => ({
	accounts: {},
	// Slot updates (all statuses, inter-slot included) give the latency reference: the first
	// moment this process hears of a slot. Cheap: ~2.5 slots/s × a few statuses.
	slots: { ref: { filterByCommitment: false, interslotUpdates: true } },
	transactions: withTransactions
		? {
				dbc: {
					vote: false,
					failed: false,
					accountInclude: [DBC_PROGRAM_ID],
					accountExclude: [],
					accountRequired: [],
				},
			}
		: {},
	transactionsStatus: {},
	blocks: {},
	blocksMeta: {},
	entry: {},
	blockFooter: {},
	accountsDataSlice: [],
	commitment: commitment === 'confirmed' ? CommitmentLevel.CONFIRMED : CommitmentLevel.PROCESSED,
	fromSlot: fromSlot === undefined ? undefined : String(fromSlot),
})

const normalize = (update: SubscribeUpdateTransaction): RawTx | null => {
	const info = update.transaction
	const message = info?.transaction?.message
	if (!info || !message || !info.meta) return null
	const keys = [
		...message.accountKeys,
		...info.meta.loadedWritableAddresses,
		...info.meta.loadedReadonlyAddresses,
	].map((k) => bs58.encode(k))
	return {
		signature: bs58.encode(info.signature),
		slot: Number(update.slot),
		blockTime: Math.floor(Date.now() / 1000),
		signer: keys[0],
		innerInstructions: info.meta.innerInstructions.flatMap((group) =>
			group.instructions.map((ix) => ({ programId: keys[ix.programIdIndex], data: ix.data })),
		),
		tokenBalances: info.meta.postTokenBalances.map((b) => ({
			mint: b.mint,
			owner: b.owner,
			decimals: b.uiTokenAmount?.decimals ?? 0,
		})),
		receivedAt: Date.now(),
	}
}

/**
 * Primary source: any Yellowstone gRPC endpoint (Helius LaserStream, Triton, QuickNode, Shyft,
 * Solami…), filtered server-side to the DBC program. Full transactions (inner instructions
 * included) arrive in one message, so there is no follow-up getTransaction call. On reconnect we
 * resubscribe with `fromSlot` set to the last slot we saw, so the gap is replayed instead of lost
 * (inserts are idempotent). The URL is only logged by hostname: some providers embed the key.
 */
export const createYellowstoneSource = (opts: GrpcOptions): TxSource => {
	const stats = { reconnects: 0, lastSlot: 0, connectedAt: 0 }
	const host = new URL(opts.url).host
	let stopped = false
	let endSession: (() => void) | null = null
	const safe = (error: unknown) => redact((error as Error).message, [opts.token, opts.url])

	const session = async (onTx: (tx: RawTx) => void, onReady: () => void): Promise<void> => {
		const stream = await openStream(
			opts,
			buildRequest(opts.commitment, stats.lastSlot || undefined),
		)
		if (stopped) {
			stream.destroy()
			return
		}
		stats.connectedAt = Date.now()
		telemetry.grpc.connectedAt = stats.connectedAt
		onReady()

		const ping = { ...buildRequest(opts.commitment), ping: { id: 1 } }
		const pingTimer = setInterval(() => stream.write(ping), PING_INTERVAL_MS)
		let lastDataAt = Date.now()
		let watchdog: ReturnType<typeof setInterval> | undefined

		try {
			await new Promise<void>((resolve) => {
				endSession = resolve
				watchdog = setInterval(() => {
					if (Date.now() - lastDataAt < STALL_TIMEOUT_MS) return
					console.warn(`[grpc] no data for ${STALL_TIMEOUT_MS / 1000}s, reconnecting`)
					resolve()
				}, 5_000)
				stream.on('data', (update: SubscribeUpdate) => {
					lastDataAt = Date.now()
					if (update.ping) {
						stream.write(ping)
						return
					}
					if (update.slot) {
						telemetry.slotSeen(Number(update.slot.slot))
						return
					}
					if (!update.transaction) return
					const tx = normalize(update.transaction)
					if (!tx) return
					if (tx.slot > stats.lastSlot) stats.lastSlot = tx.slot
					onTx(tx)
				})
				stream.on('error', (error) => {
					if (!stopped) console.error('[grpc] stream error:', safe(error))
					resolve()
				})
				stream.on('close', () => resolve())
				stream.on('end', () => resolve())
			})
		} finally {
			endSession = null
			clearInterval(pingTimer)
			clearInterval(watchdog)
			telemetry.grpc.connectedAt = 0
			stats.connectedAt = 0
			stream.destroy()
		}
	}

	return {
		name: 'grpc',
		stats,
		async start(onTx) {
			// The first connection is awaited so a bad key or endpoint fails fast.
			let firstError: Error | null = null
			let ready = false
			await new Promise<void>((resolve) => {
				const loop = async () => {
					let backoff = 500
					while (!stopped) {
						const startedAt = Date.now()
						try {
							await session(onTx, () => {
								ready = true
								resolve()
							})
						} catch (error) {
							if (!ready) {
								firstError = error as Error
								stopped = true
								break
							}
							console.error('[grpc] connect failed:', safe(error))
						}
						if (stopped) break
						if (Date.now() - startedAt > 60_000) backoff = 500
						stats.reconnects++
						telemetry.grpc.reconnects = stats.reconnects
						console.warn(`[grpc] reconnecting from slot ${stats.lastSlot} in ${backoff}ms`)
						await Bun.sleep(backoff)
						backoff = Math.min(backoff * 2, MAX_BACKOFF_MS)
					}
					resolve()
				}
				loop()
			})
			if (firstError) throw new Error(safe(firstError))
			console.log(`[grpc] subscribed to DBC transactions via ${host}`)
		},
		async stop() {
			stopped = true
			endSession?.()
		},
	}
}
