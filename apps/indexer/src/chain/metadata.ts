import { PublicKey } from '@solana/web3.js'
import { isInternalHost } from '../net'
import type { TokenMetadata } from '../solami/data-api'
import { rpcCall } from './rpc'

const METADATA_PROGRAM_ID = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s')
const OFFCHAIN_TIMEOUT_MS = 6_000
const OFFCHAIN_MAX_BYTES = 256 * 1024
const OFFCHAIN_CONCURRENCY = 4

type Found = TokenMetadata & { uri: string | null }

// ipfs.io, dweb.link and friends now answer 429 to plain HTTP clients (service-worker only),
// which is where most launchpads point their metadata. Pinata's gateway still serves them.
const IPFS_GATEWAY = 'https://gateway.pinata.cloud/ipfs/'
const DEAD_GATEWAYS = /^(ipfs\.io|dweb\.link|w3s\.link|cloudflare-ipfs\.com|nftstorage\.link)$/

const viaGateway = (value: string) => {
	if (value.startsWith('ipfs://')) return IPFS_GATEWAY + value.slice(7).replace(/^ipfs\//, '')
	try {
		const url = new URL(value)
		if (DEAD_GATEWAYS.test(url.hostname) && url.pathname.startsWith('/ipfs/'))
			return IPFS_GATEWAY + url.pathname.slice(6) + url.search
	} catch {}
	return value
}

/** Token creators control these strings: only http(s) links are ever stored. */
export const httpUrl = (value: unknown) => {
	if (typeof value !== 'string') return null
	try {
		const url = new URL(viaGateway(value.trim()))
		return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
	} catch {
		return null
	}
}

const twitterUrl = (value: unknown) =>
	httpUrl(value) ??
	(typeof value === 'string' && /^@?\w{1,15}$/.test(value.trim())
		? `https://x.com/${value.trim().replace(/^@/, '')}`
		: null)

// ---- DAS ----

type DasAsset = {
	id: string
	content?: {
		json_uri?: string
		metadata?: { name?: string; symbol?: string }
		links?: { image?: string; external_url?: string; twitter?: string }
		files?: { uri?: string }[]
	}
}

const fromDas = async (rpcUrl: string, mints: string[]): Promise<Found[]> => {
	const assets = await rpcCall<(DasAsset | null)[]>(rpcUrl, 'getAssetBatch', { ids: mints })
	return assets
		.filter((a): a is DasAsset => a !== null && Boolean(a.content?.metadata?.name))
		.map((a) => ({
			address: a.id,
			name: a.content?.metadata?.name ?? null,
			symbol: a.content?.metadata?.symbol ?? null,
			image: httpUrl(a.content?.links?.image) ?? httpUrl(a.content?.files?.[0]?.uri),
			socials: {
				x: twitterUrl(a.content?.links?.twitter),
				website: httpUrl(a.content?.links?.external_url),
			},
			uri: httpUrl(a.content?.json_uri),
		}))
}

// ---- On-chain: Metaplex metadata PDA + Token-2022 metadata extension ----

const metadataPda = (mint: string) =>
	PublicKey.findProgramAddressSync(
		[Buffer.from('metadata'), METADATA_PROGRAM_ID.toBuffer(), new PublicKey(mint).toBuffer()],
		METADATA_PROGRAM_ID,
	)[0].toBase58()

/** Metaplex Metadata: key u8, update authority, mint, then borsh strings name/symbol/uri. */
const decodeMetaplex = (data: Buffer) => {
	let offset = 1 + 32 + 32
	const read = () => {
		const length = data.readUInt32LE(offset)
		offset += 4
		const text = data
			.subarray(offset, offset + length)
			.toString('utf8')
			.replace(/\0/g, '')
			.trim()
		offset += length
		return text || null
	}
	try {
		return { name: read(), symbol: read(), uri: read() }
	} catch {
		return null
	}
}

type AccountsResult<D> = { value: ({ data: D } | null)[] }
type ParsedMint = {
	parsed?: {
		info?: {
			extensions?: {
				extension: string
				state?: { name?: string; symbol?: string; uri?: string }
			}[]
		}
	}
}

const fromChain = async (rpcUrl: string, mints: string[]): Promise<Found[]> => {
	const [pdas, parsedMints] = await Promise.all([
		rpcCall<AccountsResult<[string, string]>>(rpcUrl, 'getMultipleAccounts', [
			mints.map(metadataPda),
			{ encoding: 'base64' },
		]),
		rpcCall<AccountsResult<ParsedMint>>(rpcUrl, 'getMultipleAccounts', [
			mints,
			{ encoding: 'jsonParsed' },
		]),
	])
	const found: Found[] = []
	mints.forEach((mint, i) => {
		const pda = pdas.value[i]
		const metaplex = pda ? decodeMetaplex(Buffer.from(pda.data[0], 'base64')) : null
		const ext = parsedMints.value[i]?.data?.parsed?.info?.extensions?.find(
			(e) => e.extension === 'tokenMetadata',
		)?.state
		const meta = metaplex?.name ? metaplex : ext?.name ? ext : null
		if (!meta) return
		found.push({
			address: mint,
			name: meta.name ?? null,
			symbol: meta.symbol ?? null,
			image: null,
			socials: null,
			uri: httpUrl(meta.uri),
		})
	})
	return found
}

// ---- Off-chain JSON (image, socials) ----

const fetchJson = async (uri: string) => {
	// Creator-controlled URL fetched from our server: don't let it probe the local network.
	if (isInternalHost(new URL(uri).hostname)) return null
	const res = await fetch(uri, {
		signal: AbortSignal.timeout(OFFCHAIN_TIMEOUT_MS),
		headers: { accept: 'application/json' },
	})
	if (!res.ok || !res.body) return null
	if (Number(res.headers.get('content-length') ?? 0) > OFFCHAIN_MAX_BYTES) return null
	const reader = res.body.getReader()
	const chunks: Uint8Array[] = []
	let size = 0
	for (;;) {
		const { done, value } = await reader.read()
		if (done) break
		size += value.byteLength
		if (size > OFFCHAIN_MAX_BYTES) {
			await reader.cancel()
			return null
		}
		chunks.push(value)
	}
	return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
}

const pick = (json: Record<string, unknown>, key: string) => {
	const ext = json.extensions as Record<string, unknown> | undefined
	return json[key] ?? ext?.[key]
}

const fillOffchain = async (token: Found) => {
	if (!token.uri || (token.image && token.socials?.x && token.socials.website)) return
	try {
		const json = await fetchJson(token.uri)
		if (!json) return
		token.image ??= httpUrl(json.image)
		token.socials = {
			x: token.socials?.x ?? twitterUrl(pick(json, 'twitter')),
			website: token.socials?.website ?? httpUrl(pick(json, 'website')),
		}
	} catch {
		// Off-chain hosts are the creator's: dead links and junk JSON are routine.
	}
}

/** Name/symbol from DAS or on-chain accounts, image/socials from the off-chain JSON. */
export const fetchMetadata = async (
	rpcUrl: string,
	das: boolean,
	mints: string[],
): Promise<TokenMetadata[]> => {
	const found = await (das ? fromDas(rpcUrl, mints) : fromChain(rpcUrl, mints))
	const queue = [...found]
	await Promise.all(
		Array.from({ length: OFFCHAIN_CONCURRENCY }, async () => {
			for (let token = queue.shift(); token; token = queue.shift()) await fillOffchain(token)
		}),
	)
	return found.map(({ uri: _uri, ...token }) => token)
}
