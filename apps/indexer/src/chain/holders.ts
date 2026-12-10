import type { HoldersResponse } from '../solami/data-api'
import { rpcCall } from './rpc'

const DAS_PAGE = 1000
const DAS_MAX_PAGES = 5

type Amount = { amount: string; uiAmount: number | null; decimals: number }
type ParsedTokenAccount = { parsed?: { info?: { owner?: string } } }

/** Distinct owners with a non-zero balance, via DAS `getTokenAccounts` (capped). */
const countHolders = async (rpcUrl: string, mint: string) => {
	const owners = new Set<string>()
	for (let page = 1; page <= DAS_MAX_PAGES; page++) {
		const res = await rpcCall<{ token_accounts: { owner: string; amount: number | string }[] }>(
			rpcUrl,
			'getTokenAccounts',
			{ mint, limit: DAS_PAGE, page },
		)
		for (const account of res.token_accounts)
			if (Number(account.amount) > 0) owners.add(account.owner)
		if (res.token_accounts.length < DAS_PAGE) return { holders: owners.size, exact: true }
	}
	return { holders: owners.size, exact: false }
}

/**
 * Top holders from plain RPC: the 20 largest token accounts, resolved to their owners. The
 * holder count needs DAS (a full scan of token accounts is too heavy for a standard RPC), so
 * without it `holders` is null.
 */
export const fetchHolders = async (
	rpcUrl: string,
	das: boolean,
	mint: string,
): Promise<Omit<HoldersResponse, 'holders'> & { holders: number | null }> => {
	const [largest, supply] = await Promise.all([
		rpcCall<{ value: (Amount & { address: string })[] }>(rpcUrl, 'getTokenLargestAccounts', [mint]),
		rpcCall<{ value: Amount }>(rpcUrl, 'getTokenSupply', [mint]),
	])
	const accounts = largest.value.filter((a) => Number(a.amount) > 0)
	const parsed =
		accounts.length === 0
			? { value: [] }
			: await rpcCall<{ value: ({ data: ParsedTokenAccount } | null)[] }>(
					rpcUrl,
					'getMultipleAccounts',
					[accounts.map((a) => a.address), { encoding: 'jsonParsed' }],
				)
	const byOwner = new Map<string, number>()
	accounts.forEach((account, i) => {
		const owner = parsed.value[i]?.data?.parsed?.info?.owner ?? account.address
		byOwner.set(owner, (byOwner.get(owner) ?? 0) + (account.uiAmount ?? 0))
	})
	const total = supply.value.uiAmount ?? 0
	const top = [...byOwner]
		.sort((a, b) => b[1] - a[1])
		.map(([owner, amount]) => ({
			owner,
			amount,
			pct: total > 0 ? String(amount / total) : '0',
		}))
	const count = das ? await countHolders(rpcUrl, mint) : null
	return {
		mint,
		holders: count?.holders ?? null,
		holders_exact: count?.exact ?? false,
		supply: total,
		top,
	}
}
