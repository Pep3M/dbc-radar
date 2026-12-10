import { telemetry } from '../telemetry'

export class RateLimitedError extends Error {}

type RpcError = { code?: number; message?: string }

/**
 * Plain JSON-RPC over fetch. Every call counts towards the `dataApi` pipeline component, which
 * stands for "whatever backs enrichment" (Solami Data API or the RPC). Errors never include the
 * URL: it may carry an API key.
 */
export const rpcCall = async <T>(
	url: string,
	method: string,
	params: unknown,
	timeoutMs = 10_000,
): Promise<T> => {
	const startedAt = performance.now()
	try {
		const res = await fetch(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
			signal: AbortSignal.timeout(timeoutMs),
		})
		if (res.status === 429) throw new RateLimitedError(`${method} → 429`)
		if (!res.ok) throw new Error(`${method} → HTTP ${res.status}`)
		const body = (await res.json()) as { result?: T; error?: RpcError }
		if (body.error) {
			const error = new Error(`${method} → ${body.error.message ?? 'error'}`) as Error & {
				code?: number
			}
			error.code = body.error.code
			throw error
		}
		telemetry.dataApiRequest(performance.now() - startedAt, true)
		return body.result as T
	} catch (error) {
		telemetry.dataApiRequest(performance.now() - startedAt, false)
		if (error instanceof Error && error.name === 'TimeoutError')
			throw new Error(`${method} timed out after ${timeoutMs}ms`)
		throw error
	}
}

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

/** Whether the RPC speaks the Metaplex DAS API (Helius, Triton, QuickNode add-on…). */
export const probeDas = async (url: string) => {
	try {
		const assets = await rpcCall<unknown[]>(url, 'getAssetBatch', { ids: [USDC] }, 8_000)
		// Some RPCs accept the method but answer [null]: only a resolved asset counts.
		return Array.isArray(assets) && assets[0] != null
	} catch {
		return false
	}
}
