'use client'

import type { ReactNode } from 'react'
import type { ConnectionStatus } from '@/lib/api'
import { isNotFound } from '@/lib/api'
import { age, EMPTY } from '@/lib/format'
import { useNow } from '@/lib/hooks'
import { hostOf, MODE_LABEL, sourceHost } from '@/lib/providers'
import { useStream } from '../stream-provider'
import { Kicker, LiveDot } from '../ui'
import { ConnectionForm } from './connection-form'
import { RunGuide } from './run-guide'

const cx = (...classes: (string | false | null | undefined)[]) => classes.filter(Boolean).join(' ')

const MODE_NOTE: Record<ConnectionStatus['mode'], string> = {
	grpc: 'Yellowstone gRPC push stream · real time',
	rpc: 'RPC WebSocket (logsSubscribe) + getTransaction',
	'public-rpc': 'Free public RPC · rate limited, misses transactions',
}

const ORIGIN_LABEL: Record<ConnectionStatus['origin'], string> = {
	browser: 'saved from this panel',
	env: 'env vars',
	default: 'built-in defaults',
}

const METADATA_LABEL = {
	solami: 'Solami Data API',
	das: 'RPC · DAS',
	onchain: 'on-chain (Metaplex)',
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
	<div className="grid grid-cols-[96px_minmax(0,1fr)] items-baseline gap-3 border-b border-line-soft py-2.5">
		<dt className="label">{label}</dt>
		<dd className="min-w-0 font-mono text-data break-words text-ink">{children}</dd>
	</div>
)

const Muted = ({ children }: { children: ReactNode }) => (
	<span className="text-ink-3">{children}</span>
)

const StatusPanel = ({ status, now }: { status: ConnectionStatus; now: number }) => {
	const host = sourceHost(status)
	return (
		<section className="min-w-0 border-t border-line">
			<header className="flex items-baseline justify-between gap-3 pt-4 pb-1">
				<h2 className="font-display text-section font-bold tracking-[0.03em] uppercase">Status</h2>
				<span className="font-mono text-[10.5px] text-ink-3">
					{ORIGIN_LABEL[status.origin]}
					{status.updatedAt && now ? ` · ${age(status.updatedAt, now)} ago` : ''}
				</span>
			</header>
			<dl>
				<Row label="Source">
					<span className="flex items-center gap-2">
						<LiveDot status={status.connected ? 'live' : 'offline'} size={8} />
						<span className={status.connected ? 'text-ink' : 'text-sell'}>
							{MODE_LABEL[status.mode]} · {status.connected ? 'connected' : 'disconnected'}
						</span>
					</span>
					<span className="block pt-0.5 text-data-s text-ink-3">{MODE_NOTE[status.mode]}</span>
				</Row>
				<Row label="gRPC">
					{status.grpc.url ? (
						<>
							{hostOf(status.grpc.url)}
							<span className="block pt-0.5 text-data-s text-ink-3">
								token {status.grpc.hasToken ? `•••• ${status.grpc.tokenHint ?? ''}` : 'none'}
							</span>
						</>
					) : (
						<Muted>not configured</Muted>
					)}
				</Row>
				<Row label="RPC">
					{status.rpc.isPublic ? <Muted>public · </Muted> : null}
					{status.rpc.url}
					<span className="block pt-0.5 text-data-s text-ink-3">
						ws {status.rpc.wsUrl ?? 'derived'} · DAS {status.rpc.das ? 'yes' : 'no'}
					</span>
				</Row>
				<Row label="Solami">
					{status.solami.hasKey ? (
						<>
							•••• {status.solami.keyHint ?? ''}
							<span
								className={cx(
									'block pt-0.5 text-data-s',
									status.solami.reachable === false ? 'text-sell' : 'text-ink-3',
								)}
							>
								{status.solami.reachable == null
									? 'not checked yet'
									: status.solami.reachable
										? 'reachable'
										: 'unreachable'}
							</span>
						</>
					) : (
						<Muted>no key · optional</Muted>
					)}
				</Row>
				<Row label="Metadata">{METADATA_LABEL[status.enrichment.metadata]}</Row>
				<Row label="Holders">
					{status.enrichment.holders === 'solami' ? (
						'Solami Data API · count + tags'
					) : (
						<>
							Solana RPC · top holders
							<span className="block pt-0.5 text-data-s text-ink-3">
								{status.rpc.das
									? 'count via DAS · no wallet tags'
									: 'no count (needs DAS or Solami)'}
							</span>
						</>
					)}
				</Row>
				<Row label="Mcap / liq.">
					{status.enrichment.market === 'solami' ? (
						'Solami Blur'
					) : (
						<Muted>off · needs Solami</Muted>
					)}
				</Row>
				{status.lastError && (
					<Row label="Last error">
						<span className="text-sell">▼ {status.lastError}</span>
					</Row>
				)}
			</dl>
			{host && (
				<p className="pt-2.5 font-mono text-[10.5px] text-ink-3">
					Streaming from <span className="text-ink-2">{host}</span>
				</p>
			)}
		</section>
	)
}

const Notice = ({ children }: { children: ReactNode }) => (
	<p className="hatch-sell border border-line px-4 py-3 font-mono text-data leading-[1.6] text-ink-2">
		{children}
	</p>
)

export const SettingsView = () => {
	const { connection, connectionError, refreshConnection } = useStream()
	const now = useNow(5000)
	const missing = isNotFound(connectionError)
	const unreachable = !!connectionError && !missing
	const status = connection
	const loading = !status && !connectionError

	return (
		<div className="mx-auto flex w-full max-w-[1520px] flex-col gap-9 px-4 pt-9 pb-14 sm:px-8">
			<div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
				<div className="flex flex-col gap-3">
					<Kicker>Connection</Kicker>
					<h1 className="m-0 max-w-[18ch] font-display text-[clamp(40px,4.4vw,64px)] leading-[0.95] font-bold text-balance">
						Bring your own provider
					</h1>
					<p className="max-w-[56ch] text-body-l text-pretty text-ink-2">
						Any Yellowstone gRPC endpoint, or any Solana RPC with WebSocket. With nothing set, the
						radar falls back to the free public RPC and misses transactions.
					</p>
				</div>
				<div className="flex gap-7">
					<div className="flex flex-col gap-0.5">
						<span className="font-mono text-[9.5px] tracking-label text-ink-3">MODE</span>
						<span
							className={cx(
								'num font-display text-[44px] leading-none font-bold',
								status?.mode === 'public-rpc' && 'text-sell',
							)}
						>
							{status ? MODE_LABEL[status.mode] : EMPTY}
						</span>
					</div>
					<div className="flex flex-col gap-0.5">
						<span className="font-mono text-[9.5px] tracking-label text-ink-3">PANEL</span>
						<span className="num font-display text-[44px] leading-none font-bold">
							{status ? (status.editable ? 'Editable' : 'Read-only') : EMPTY}
						</span>
					</div>
				</div>
			</div>

			{missing && (
				<Notice>
					This indexer build doesn&apos;t expose <code className="text-ink">/api/settings</code>{' '}
					yet. Update it to configure the provider from here.
				</Notice>
			)}
			{unreachable && (
				<Notice>
					Indexer unreachable: can&apos;t read or change its connection settings.
					{status ? ' Showing the last known status.' : ''}
				</Notice>
			)}

			<div className="flex flex-wrap items-start gap-x-12 gap-y-9">
				<div
					className={cx(
						'flex min-w-0 flex-[1_1_360px] flex-col gap-9',
						unreachable && status && 'opacity-50 grayscale',
					)}
				>
					{status ? (
						<StatusPanel status={status} now={now} />
					) : (
						<section className="border-t border-line pt-4">
							<h2 className="font-display text-section font-bold tracking-[0.03em] uppercase">
								Status
							</h2>
							<p className="py-6 font-mono text-data text-ink-3">
								{loading ? 'Reading connection from indexer…' : 'No status available.'}
							</p>
						</section>
					)}
				</div>
				<div className="flex min-w-0 flex-[999_1_560px] flex-col gap-9">
					{status?.editable && !unreachable ? (
						<ConnectionForm status={status} onSaved={() => void refreshConnection()} />
					) : loading ? null : (
						<RunGuide />
					)}
				</div>
			</div>
		</div>
	)
}
