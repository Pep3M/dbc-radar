import { Connection, PublicKey, type VersionedTransactionResponse } from '@solana/web3.js'
import bs58 from 'bs58'
import { DBC_PROGRAM_ID } from '../decoder/dbc'
import type { RawTx } from '../domain/types'
import { maskUrl, redact } from '../net'
import { telemetry } from '../telemetry'
import type { TxHandler, TxSource } from './types'

const MAX_QUEUE = 500

export const normalizeRpcTx = (signature: string, res: VersionedTransactionResponse): RawTx => {
	const message = res.transaction.message
	const loaded = res.meta?.loadedAddresses
	const keys = [
		...message.staticAccountKeys.map((k) => k.toBase58()),
		...(loaded?.writable ?? []).map((k) => k.toBase58()),
		...(loaded?.readonly ?? []).map((k) => k.toBase58()),
	]
	return {
		signature,
		slot: res.slot,
		blockTime: res.blockTime ?? Math.floor(Date.now() / 1000),
		signer: keys[0],
		innerInstructions: (res.meta?.innerInstructions ?? []).flatMap((group) =>
			group.instructions.map((ix) => ({
				programId: keys[ix.programIdIndex],
				data: bs58.decode(ix.data),
			})),
		),
		tokenBalances: (res.meta?.postTokenBalances ?? []).map((b) => ({
			mint: b.mint,
			owner: b.owner ?? '',
			decimals: b.uiTokenAmount.decimals,
		})),
		receivedAt: Date.now(),
	}
}

export type RpcOptions = { rpcUrl: string; wsUrl: string | null; maxConcurrency: number }

/**
 * Source for any Solana RPC with WebSocket support: logsSubscribe gives only signatures, so
 * every event costs an extra getTransaction round trip. Rate limits (harsh on the public RPC)
 * make this lossy under load: the queue drops the oldest signatures when it fills up.
 */
export const createRpcSource = (opts: RpcOptions): TxSource => {
	const connection = new Connection(opts.rpcUrl, {
		commitment: 'confirmed',
		wsEndpoint: opts.wsUrl ?? undefined,
	})
	const queue: string[] = []
	let inFlight = 0
	let subscriptionId: number | null = null
	let onTx: TxHandler = () => {}
	let dropped = 0
	let stopped = false

	const fetchTx = async (signature: string, attempt = 0): Promise<void> => {
		if (stopped) return
		try {
			const res = await connection.getTransaction(signature, {
				commitment: 'confirmed',
				maxSupportedTransactionVersion: 1,
			})
			if (stopped) return
			if (res) onTx(normalizeRpcTx(signature, res))
			else if (attempt < 3) {
				await Bun.sleep(500 * (attempt + 1))
				return fetchTx(signature, attempt + 1)
			}
		} catch (error) {
			if (attempt < 3) {
				await Bun.sleep(1000 * 2 ** attempt)
				return fetchTx(signature, attempt + 1)
			}
			telemetry.grpc.errors++
			console.warn(
				`[rpc] getTransaction failed for ${signature}:`,
				redact((error as Error).message, [opts.rpcUrl, opts.wsUrl]),
			)
		}
	}

	const pump = () => {
		while (!stopped && inFlight < opts.maxConcurrency && queue.length > 0) {
			const signature = queue.shift() as string
			inFlight++
			fetchTx(signature).finally(() => {
				inFlight--
				pump()
			})
		}
	}

	return {
		name: 'rpc',
		async start(handler) {
			onTx = handler
			subscriptionId = connection.onLogs(
				new PublicKey(DBC_PROGRAM_ID),
				(logs, ctx) => {
					if (logs.err || stopped) return
					telemetry.slotSeen(ctx.slot)
					if (queue.length >= MAX_QUEUE) {
						queue.shift()
						if (++dropped % 100 === 1) console.warn(`[rpc] queue full, dropped ${dropped} txs`)
					}
					queue.push(logs.signature)
					pump()
				},
				'confirmed',
			)
			// web3.js connects the socket lazily and reconnects on its own; there is no "connected"
			// signal to await, so the HTTP check in providers.ts is what validates the endpoint.
			telemetry.grpc.connectedAt = Date.now()
			console.log(`[rpc] subscribed to DBC logs via ${maskUrl(opts.rpcUrl)}`)
		},
		async stop() {
			stopped = true
			queue.length = 0
			telemetry.grpc.connectedAt = 0
			if (subscriptionId !== null) await connection.removeOnLogsListener(subscriptionId)
			subscriptionId = null
			// Private API, but the only way to drop the socket now instead of after the idle timeout.
			;(connection as unknown as { _rpcWebSocket?: { close: () => void } })._rpcWebSocket?.close()
		},
	}
}
