import type {
	AlertsState,
	ConnectionStatus,
	GlobalStats,
	Health,
	Pipeline,
	PoolDetail,
	PoolSort,
	PoolSummary,
	SettingsInput,
	SettingsTestResult,
} from '@dbc-radar/indexer/types'

export type {
	AlertDelivery,
	AlertFired,
	AlertPayload,
	AlertsState,
	AlertType,
	ConnectionStatus,
	GlobalStats,
	Health,
	LatencySample,
	LiveEvent,
	Pipeline,
	PipelineComponent,
	PoolDetail,
	PoolSummary,
	RiskFlag,
	SettingsCheck,
	SettingsInput,
	SettingsTestResult,
	SourceMode,
} from '@dbc-radar/indexer/types'

export const apiBase = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ''}/api`

const get = async <T>(path: string): Promise<T> => {
	const res = await fetch(`${apiBase}${path}`, { cache: 'no-store' })
	if (!res.ok) throw new Error(`${res.status} ${path}`)
	return res.json() as Promise<T>
}

export type Tab = PoolSort | 'graduated'

export const api = {
	pools: (tab: Tab) =>
		tab === 'graduated'
			? get<PoolSummary[]>('/graduated?limit=50')
			: get<PoolSummary[]>(`/pools?sort=${tab}&limit=50${tab === 'new' ? '&onlyNew=1' : ''}`),
	pool: (pool: string) => get<PoolDetail>(`/pools/${pool}`),
	stats: () => get<GlobalStats>('/stats'),
	health: () => get<Health>('/health'),
	alerts: () => get<AlertsState>('/alerts'),
	pipeline: () => get<Pipeline>('/pipeline'),
	settings: () => get<ConnectionStatus>('/settings'),
}

/** Error from POST /api/settings: `status` 403 = locked, 400 = bad input (`field` names it). */
export class SettingsError extends Error {
	constructor(
		message: string,
		readonly status: number,
		readonly field?: string,
	) {
		super(message)
	}
}

const postSettings = async <T>(input: SettingsInput, dryRun: boolean): Promise<T> => {
	let res: Response
	try {
		res = await fetch(`${apiBase}/settings${dryRun ? '?dryRun=1' : ''}`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(input),
			cache: 'no-store',
		})
	} catch {
		throw new SettingsError('Indexer unreachable', 0)
	}
	const body = (await res.json().catch(() => null)) as
		| (T & { error?: string; field?: string })
		| null
	if (!res.ok || !body) {
		const error = body?.error
		const message =
			res.status === 403 || error === 'locked'
				? 'Settings are locked on this instance'
				: res.status === 404
					? 'This indexer build has no /api/settings yet'
					: (error ?? `Request failed (${res.status})`)
		throw new SettingsError(message, res.status, body?.field)
	}
	return body
}

export const settingsApi = {
	save: (input: SettingsInput) => postSettings<ConnectionStatus>(input, false),
	test: (input: SettingsInput) => postSettings<SettingsTestResult>(input, true),
}

/** `get` throws `Error('404 /path')`: true when the indexer build doesn't expose that endpoint. */
export const isNotFound = (error: Error | null | undefined) => !!error?.message.startsWith('404 ')
