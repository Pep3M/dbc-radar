'use client'

import { createContext, type ReactNode, useContext } from 'react'
import { api, type ConnectionStatus, type Health } from '@/lib/api'
import {
	type BrowserLatency,
	type FeedItem,
	type LiveListener,
	useLiveStream,
	usePolling,
} from '@/lib/hooks'

export type StreamState = {
	/** Latest live events, newest first (max 60), flushed at 4 Hz. */
	items: FeedItem[]
	/** SSE connection to the indexer is open. */
	connected: boolean
	/** Events received by this browser in the trailing 60 s. */
	eventsPerMinute: number
	/** Slot → receive / paint measured in this tab (refreshed every 2 s). */
	latency: BrowserLatency
	/** Indexer health, polled every 5 s (null until the first response). */
	health: Health | null
	/** The health endpoint is failing: indexer unreachable. */
	healthError: Error | null
	/** Provider settings of the indexer (GET /api/settings, every 15 s); null until it answers. */
	connection: ConnectionStatus | null
	/** Last /api/settings failure (404 = indexer build without the endpoint). */
	connectionError: Error | null
	/** Re-fetch /api/settings now (after saving). */
	refreshConnection: () => Promise<void>
	/** Raw, unbatched events for mutable models (canvas). Returns an unsubscribe function. */
	subscribe: (listener: LiveListener) => () => void
}

const StreamContext = createContext<StreamState | null>(null)

/** Mounted once in the root layout: one EventSource, one health and one settings poll for the app. */
export const StreamProvider = ({ children }: { children: ReactNode }) => {
	const stream = useLiveStream()
	const { data: health, error: healthError } = usePolling(api.health, 5000)
	const settings = usePolling(api.settings, 15_000)
	return (
		<StreamContext.Provider
			value={{
				...stream,
				health,
				healthError,
				connection: settings.data,
				connectionError: settings.error,
				refreshConnection: settings.refresh,
			}}
		>
			{children}
		</StreamContext.Provider>
	)
}

export const useStream = () => {
	const value = useContext(StreamContext)
	if (!value) throw new Error('useStream must be used inside <StreamProvider>')
	return value
}
