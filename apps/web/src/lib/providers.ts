import type { ConnectionStatus, SourceMode } from './api'

/*
 * Provider-aware copy. The indexer runs on whatever the operator plugged in (any Yellowstone
 * gRPC, any Solana RPC, or the free public RPC), and Solami is an optional extra, so labels
 * are derived from /api/settings and /api/pipeline instead of naming one vendor.
 */

/** Hostname of a URL (masked URLs parse fine); the input itself if it doesn't parse. */
export const hostOf = (url: string | null | undefined) => {
	if (!url) return null
	try {
		return new URL(url.includes('://') ? url : `https://${url}`).hostname.replace(/^www\./, '')
	} catch {
		return url
	}
}

/** `laserstream-mainnet-fra.helius-rpc.com` → `laserstream…helius`. */
export const shortHost = (host: string | null | undefined) => {
	if (!host) return null
	const parts = host.split('.')
	if (parts.length <= 2 || host.length <= 22) return host
	const first = parts[0].split('-')[0]
	const name = parts[parts.length - 2].replace(/-rpc$/, '')
	return `${first}…${name}`
}

export const MODE_LABEL: Record<SourceMode, string> = {
	grpc: 'gRPC',
	rpc: 'RPC',
	'public-rpc': 'Public RPC',
}

/** Host of the active transaction source. */
export const sourceHost = (c: ConnectionStatus) =>
	c.mode === 'grpc' ? hostOf(c.grpc.url) : c.mode === 'rpc' ? hostOf(c.rpc.url) : null

/** Header chip text: `gRPC · laserstream…helius`, `RPC · mainnet…helius`, `Public RPC · lossy`. */
export const modeChip = (c: ConnectionStatus) => {
	if (c.mode === 'public-rpc') return 'Public RPC · lossy'
	const host = shortHost(sourceHost(c))
	return host ? `${MODE_LABEL[c.mode]} · ${host}` : MODE_LABEL[c.mode]
}

/** Market cap / liquidity only exist with a Solami key (Blur). */
export const marketHint = (c: ConnectionStatus | null) =>
	!c ? undefined : c.enrichment.market === 'solami' ? 'via Solami Blur' : 'needs a Solami key'

/** Where the holder count comes from, or what it needs when nothing provides it. */
export const holdersHint = (c: ConnectionStatus | null) => {
	if (!c) return undefined
	if (c.enrichment.holders === 'solami') return 'via Solami Data API'
	return c.rpc.das ? 'via RPC · DAS' : 'needs DAS (Helius) or Solami'
}

/** Source line under the top-holders list. */
export const holdersSource = (c: ConnectionStatus | null) => {
	if (!c) return 'via the indexer'
	if (c.enrichment.holders === 'solami') return 'via Solami Data API'
	return c.rpc.das ? 'via Solana RPC + DAS' : 'via Solana RPC'
}

/** Holder count unavailable with the current setup (no DAS, no Solami). */
export const holderCountUnavailable = (c: ConnectionStatus | null) =>
	!!c && c.enrichment.holders !== 'solami' && !c.rpc.das

export const HOLDER_COUNT_NEEDS = 'Holder count needs DAS (Helius) or a Solami key'
