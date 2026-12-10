'use client'

import { type ReactNode, useEffect, useRef, useState } from 'react'
import {
	type ConnectionStatus,
	type SettingsCheck,
	SettingsError,
	type SettingsInput,
	type SettingsTestResult,
	settingsApi,
} from '@/lib/api'
import { MODE_LABEL, modeChip } from '@/lib/providers'
import { Button } from '../ui'
import { EMPTY_FIELD, type FieldState, fieldInput, SettingField } from './fields'
import { GRPC_PROVIDERS, ProviderList, RPC_PROVIDERS } from './providers'

const cx = (...classes: (string | false | null | undefined)[]) => classes.filter(Boolean).join(' ')

type Key = 'grpcUrl' | 'grpcToken' | 'rpcUrl' | 'rpcWsUrl' | 'solamiApiKey'
type Fields = Record<Key, FieldState>

const EMPTY_FIELDS: Fields = {
	grpcUrl: EMPTY_FIELD,
	grpcToken: EMPTY_FIELD,
	rpcUrl: EMPTY_FIELD,
	rpcWsUrl: EMPTY_FIELD,
	solamiApiKey: EMPTY_FIELD,
}

const toInput = (fields: Fields): SettingsInput => {
	const input: SettingsInput = {}
	for (const key of Object.keys(fields) as Key[]) {
		const value = fieldInput(fields[key])
		if (value !== undefined) input[key] = value
	}
	return input
}

type Busy = null | 'test' | 'save' | 'reset'
type Outcome =
	| { kind: 'saved'; status: ConnectionStatus }
	| { kind: 'reset'; status: ConnectionStatus }
	| { kind: 'error'; message: string; field?: string }
	| null

const secretHint = (has: boolean, hint: string | null, empty: string) =>
	has ? `••••${hint ? ` ${hint}` : ''} — leave empty to keep` : empty

/** Elapsed seconds while `on`, for the 10–15 s validation. */
const useElapsed = (on: boolean) => {
	const [sec, setSec] = useState(0)
	useEffect(() => {
		if (!on) return
		const t0 = Date.now()
		setSec(0)
		const timer = setInterval(() => setSec(Math.floor((Date.now() - t0) / 1000)), 250)
		return () => clearInterval(timer)
	}, [on])
	return sec
}

const Block = ({
	index,
	title,
	tag,
	intro,
	children,
}: {
	index: string
	title: string
	tag: string
	intro: ReactNode
	children: ReactNode
}) => (
	<fieldset className="flex min-w-0 flex-col gap-4 border-t border-line pt-4">
		<legend className="contents">
			<span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
				<span className="font-mono text-data-s text-ink-3">{index}</span>
				<span className="font-display text-section font-bold tracking-[0.03em] uppercase">
					{title}
				</span>
				<span className="font-mono text-[9.5px] tracking-label text-ink-3 uppercase">{tag}</span>
			</span>
		</legend>
		<p className="-mt-2 max-w-[62ch] text-body-s leading-[1.55] text-ink-2">{intro}</p>
		{children}
	</fieldset>
)

const CheckRow = ({ name, check }: { name: string; check: SettingsCheck | null }) => (
	<li className="grid grid-cols-[80px_20px_64px_minmax(0,1fr)] items-baseline gap-2 border-b border-line-soft py-2 font-mono text-data last:border-b-0">
		<span className="text-ink-2">{name}</span>
		{check == null ? (
			<>
				<span aria-hidden="true" className="text-ink-3">
					·
				</span>
				<span className="text-ink-3">skipped</span>
				<span className="text-ink-3">not configured</span>
			</>
		) : (
			<>
				<span aria-hidden="true" className={check.ok ? 'text-ink' : 'text-sell'}>
					{check.ok ? '✓' : '✗'}
				</span>
				<span className={cx('tabular-nums', check.ok ? 'text-ink' : 'text-sell')}>
					{check.ok ? 'ok' : 'failed'}
					<span className="sr-only">,</span>
				</span>
				<span className="min-w-0 break-words text-ink-3">
					{check.ms != null && `${check.ms} ms`}
					{check.error && <span className="text-sell"> {check.error}</span>}
				</span>
			</>
		)}
	</li>
)

export const ConnectionForm = ({
	status,
	onSaved,
}: {
	status: ConnectionStatus
	onSaved: () => void
}) => {
	const [fields, setFields] = useState<Fields>(EMPTY_FIELDS)
	const [busy, setBusy] = useState<Busy>(null)
	const [outcome, setOutcome] = useState<Outcome>(null)
	const [test, setTest] = useState<SettingsTestResult | null>(null)
	const [confirmReset, setConfirmReset] = useState(false)
	const elapsed = useElapsed(busy != null)
	const grpcUrlRef = useRef<HTMLInputElement>(null)
	const rpcUrlRef = useRef<HTMLInputElement>(null)

	const set = (key: Key) => (next: FieldState) => {
		setFields((f) => ({ ...f, [key]: next }))
		if (outcome?.kind === 'error' && outcome.field === key) setOutcome(null)
	}
	const fieldError = (key: Key) =>
		outcome?.kind === 'error' && outcome.field === key ? outcome.message : null
	const dirty = Object.keys(toInput(fields)).length > 0

	const run = async (kind: Exclude<Busy, null>) => {
		setBusy(kind)
		setOutcome(null)
		setConfirmReset(false)
		try {
			if (kind === 'test') {
				setTest(null)
				setTest(await settingsApi.test(toInput(fields)))
			} else {
				const next = await settingsApi.save(kind === 'reset' ? { reset: true } : toInput(fields))
				// Secrets leave the DOM as soon as the indexer has them.
				setFields(EMPTY_FIELDS)
				setTest(null)
				setOutcome({ kind: kind === 'reset' ? 'reset' : 'saved', status: next })
				onSaved()
			}
		} catch (err) {
			const e = err instanceof SettingsError ? err : null
			setOutcome({
				kind: 'error',
				message: e?.message ?? (err as Error).message,
				field: e?.field,
			})
		} finally {
			setBusy(null)
		}
	}

	const fillTemplate = (key: 'grpcUrl' | 'rpcUrl', value: string) => {
		set(key)({ value, clear: false })
		const ref = key === 'grpcUrl' ? grpcUrlRef : rpcUrlRef
		requestAnimationFrame(() => {
			const el = ref.current
			if (!el) return
			el.focus()
			el.setSelectionRange(value.length, value.length)
		})
	}

	const g = status.grpc
	const r = status.rpc
	const s = status.solami
	const topError =
		outcome?.kind === 'error' && !(outcome.field && outcome.field in fields) ? outcome : null

	return (
		<form
			className="flex flex-col gap-9"
			onSubmit={(e) => {
				e.preventDefault()
				if (busy == null) run('save')
			}}
		>
			<p className="hatch-ink border border-line px-4 py-3 font-mono text-data-s leading-[1.6] text-ink-2">
				Keys are sent once to <span className="text-ink">this indexer</span> and stored in its
				SQLite database (<code className="text-ink">data/</code>), never in your browser. They are
				never sent back: only the last 4 characters. Empty fields keep what is stored.
			</p>

			<Block
				index="A"
				title="Yellowstone gRPC"
				tag="best · real time"
				intro="A Yellowstone (Geyser) gRPC stream pushes every DBC transaction as it lands. Any provider works; leave it empty to stream from the RPC below instead."
			>
				<SettingField
					label="gRPC endpoint"
					state={fields.grpcUrl}
					onChange={set('grpcUrl')}
					inputRef={grpcUrlRef}
					placeholder={g.url ?? 'https://… (copy it from your provider dashboard)'}
					canClear={g.url != null}
					error={fieldError('grpcUrl')}
				/>
				<SettingField
					label="x-token"
					secret
					type="text"
					state={fields.grpcToken}
					onChange={set('grpcToken')}
					placeholder={secretHint(g.hasToken, g.tokenHint, 'token / API key')}
					canClear={g.hasToken}
					error={fieldError('grpcToken')}
				/>
				<ProviderList providers={GRPC_PROVIDERS} onTemplate={(v) => fillTemplate('grpcUrl', v)} />
			</Block>

			<Block
				index="B"
				title="Solana RPC"
				tag="required · free tiers work"
				intro="Used for logsSubscribe + getTransaction when there is no gRPC, and for metadata, holders and curve configs either way. With DAS (Helius) the radar also gets holder counts."
			>
				<SettingField
					label="HTTP URL"
					state={fields.rpcUrl}
					onChange={set('rpcUrl')}
					inputRef={rpcUrlRef}
					placeholder={
						r.isPublic
							? 'empty = public mainnet-beta RPC (lossy)'
							: `${r.url} — leave empty to keep`
					}
					canClear={!r.isPublic}
					clearNote="Will be cleared on save: falls back to env / public RPC"
					error={fieldError('rpcUrl')}
					note={
						r.isPublic
							? 'Now: public RPC, rate limited.'
							: `Now: ${r.url}${r.das ? ' · DAS available' : ''}`
					}
				/>
				<SettingField
					label="WebSocket URL · optional"
					state={fields.rpcWsUrl}
					onChange={set('rpcWsUrl')}
					placeholder={r.wsUrl ? `${r.wsUrl} — leave empty to keep` : 'wss://… (derived from HTTP)'}
					canClear={r.wsUrl != null}
					error={fieldError('rpcWsUrl')}
				/>
				<ProviderList providers={RPC_PROVIDERS} onTemplate={(v) => fillTemplate('rpcUrl', v)} />
			</Block>

			<Block
				index="C"
				title="Solami extras"
				tag="optional"
				intro={
					<>
						A{' '}
						<a
							href="https://solami.dev"
							target="_blank"
							rel="noopener noreferrer"
							className="text-ink underline decoration-line hover:text-signal"
						>
							Solami
						</a>{' '}
						API key adds market cap and liquidity (Blur), holder counts and CREATOR / BOT / FRESH
						wallet tags (Data API). Everything else works without it.
					</>
				}
			>
				<SettingField
					label="Solami API key"
					secret
					type="text"
					state={fields.solamiApiKey}
					onChange={set('solamiApiKey')}
					placeholder={secretHint(s.hasKey, s.keyHint, 'optional')}
					canClear={s.hasKey}
					error={fieldError('solamiApiKey')}
					note={
						s.hasKey
							? s.reachable === false
								? 'Stored key, but Solami is not reachable right now.'
								: s.reachable
									? 'Stored key · Solami reachable.'
									: 'Stored key.'
							: undefined
					}
				/>
			</Block>

			<div className="flex flex-col gap-4 border-t border-line pt-5">
				<div className="flex flex-wrap items-center gap-2.5">
					<Button type="button" onClick={() => run('test')} disabled={busy != null}>
						{busy === 'test' ? `Testing… ${elapsed}s` : 'Test'}
					</Button>
					<Button
						type="submit"
						variant="solid"
						disabled={busy != null || !dirty}
						className="disabled:cursor-not-allowed disabled:opacity-40"
					>
						{busy === 'save' ? `Connecting… ${elapsed}s` : 'Save & connect'}
					</Button>
					<span className="flex-1" />
					{confirmReset ? (
						<span
							role="group"
							aria-label="Confirm reset"
							className="flex flex-wrap items-center gap-2 font-mono text-data-s text-ink-2"
						>
							Drop everything saved here?
							<Button size="sm" onClick={() => run('reset')} disabled={busy != null}>
								Yes, reset
							</Button>
							<Button size="sm" onClick={() => setConfirmReset(false)} className="border-line">
								Cancel
							</Button>
						</span>
					) : (
						<button
							type="button"
							onClick={() => setConfirmReset(true)}
							disabled={busy != null || status.origin !== 'browser'}
							title={status.origin !== 'browser' ? 'Nothing saved from the browser' : undefined}
							className="font-mono text-data-s tracking-[0.04em] text-ink-3 uppercase underline decoration-line underline-offset-[3px] hover:text-ink disabled:cursor-not-allowed disabled:no-underline disabled:opacity-50"
						>
							{busy === 'reset' ? `Resetting… ${elapsed}s` : 'Reset to env defaults'}
						</button>
					)}
				</div>

				<div aria-live="polite" className="flex flex-col gap-3">
					{(busy === 'save' || busy === 'reset' || busy === 'test') && (
						<p className="font-mono text-data-s text-ink-3">
							{busy === 'test' ? 'Checking each endpoint' : 'Validating and reconnecting'}: this can
							take 10–15 s.
						</p>
					)}
					{topError && (
						<p className="hatch-sell border border-line px-4 py-3 font-mono text-data text-ink">
							<span className="text-sell">▼ </span>
							{topError.message}
						</p>
					)}
					{(outcome?.kind === 'saved' || outcome?.kind === 'reset') && (
						<p className="border border-line px-4 py-3 font-mono text-data text-ink">
							<span className="text-signal">● </span>
							{outcome.kind === 'reset' ? 'Back to env defaults' : 'Saved'} · now{' '}
							{outcome.status.connected ? 'streaming from' : 'trying'} {modeChip(outcome.status)}
							{outcome.status.lastError && (
								<span className="block pt-1 text-sell">{outcome.status.lastError}</span>
							)}
						</p>
					)}
					{test && (
						<div className="border border-line px-4 py-2">
							<p className="label pt-1 pb-1.5">Test · nothing saved</p>
							<ul>
								<CheckRow name={MODE_LABEL.grpc} check={test.grpc} />
								<CheckRow name={MODE_LABEL.rpc} check={test.rpc} />
								<CheckRow name="Solami" check={test.solami} />
							</ul>
						</div>
					)}
				</div>
			</div>
		</form>
	)
}
