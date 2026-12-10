'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import type { ConnectionStatus } from '@/lib/api'
import { MODE_LABEL } from '@/lib/providers'

const STORAGE_KEY = 'dbc-radar:provider-banner'

/** What the banner is about; dismissing one state doesn't hide a different one later. */
const bannerKey = (c: ConnectionStatus) => (c.connected ? c.mode : `${c.mode}:down`)

/**
 * Nudge shown on the radar while it runs on the free public RPC or its source is down. Links
 * to /settings (editable form locally, run-it-yourself guide on the public site). Dismissal
 * is per state and lives in localStorage, read only after mount.
 */
export const ProviderBanner = ({ connection }: { connection: ConnectionStatus | null }) => {
	const [dismissed, setDismissed] = useState<string | null | undefined>(undefined)
	useEffect(() => {
		try {
			setDismissed(localStorage.getItem(STORAGE_KEY))
		} catch {
			setDismissed(null)
		}
	}, [])

	if (!connection || dismissed === undefined) return null
	const down = !connection.connected
	if (!down && connection.mode !== 'public-rpc') return null
	const key = bannerKey(connection)
	if (dismissed === key) return null

	const dismiss = () => {
		setDismissed(key)
		try {
			localStorage.setItem(STORAGE_KEY, key)
		} catch {
			// Private mode / storage disabled: dismissal lasts for this page view.
		}
	}

	return (
		<div
			role="status"
			className="hatch-sell flex items-center gap-x-4 gap-y-2 border-b border-line px-4 py-2.5 font-mono text-data-s sm:px-8"
		>
			<span aria-hidden="true" className="shrink-0 text-sell">
				▼
			</span>
			<span className="min-w-0 flex-1 text-ink">
				{down ? (
					<>
						{MODE_LABEL[connection.mode]} source disconnected
						{connection.lastError ? (
							<span className="text-ink-2"> · {connection.lastError}</span>
						) : null}
						.{' '}
					</>
				) : (
					<>Running on the free public RPC — lossy and rate limited. </>
				)}
				<Link
					href="/settings"
					className="whitespace-nowrap text-ink underline decoration-sell underline-offset-[3px] hover:text-signal hover:decoration-signal"
				>
					{down ? 'Check the connection →' : 'Plug in your own provider →'}
				</Link>
			</span>
			<button
				type="button"
				onClick={dismiss}
				aria-label="Dismiss"
				className="-my-1 shrink-0 px-2 py-1 text-[13px] leading-none text-ink-3 hover:text-ink"
			>
				×
			</button>
		</div>
	)
}
