import type { ReactNode } from 'react'
import { ExternalLink } from '../ui'
import { Command } from './fields'

const REPO = 'https://github.com/Pep3M/dbc-radar'

const Step = ({ n, title, children }: { n: string; title: string; children: ReactNode }) => (
	<li className="grid grid-cols-[34px_minmax(0,1fr)] gap-x-3 gap-y-2 border-b border-line-soft py-4 last:border-b-0">
		<span className="num pt-0.5 text-data-s text-ink-3">{n}</span>
		<div className="flex min-w-0 flex-col gap-2.5">
			<span className="text-[15px] font-semibold">{title}</span>
			{children}
		</div>
	</li>
)

/**
 * "Run it with your own key": shown where settings are read-only (the public site). Keys are
 * pasted into your own indexer, never into someone else's server.
 */
export const RunGuide = () => (
	<section className="flex min-w-0 flex-col border-t border-line">
		<header className="flex flex-wrap items-baseline justify-between gap-3 pt-4 pb-1">
			<h2 className="font-display text-section font-bold tracking-[0.03em] uppercase">
				Run it with your own key
			</h2>
			<span className="font-mono text-[10.5px] text-ink-3">~2 minutes · local first</span>
		</header>
		<p className="max-w-[62ch] pt-1 pb-2 text-body leading-[1.55] text-ink-2">
			This public radar runs on its operator&apos;s connection, and nobody should paste a key into
			someone else&apos;s server. Run your own copy instead: the settings panel there is editable,
			and your key stays on your machine.
		</p>
		<p className="pb-2 font-mono text-data-s text-ink-3">
			Needs <span className="text-ink-2">Bun ≥ 1.2</span> and{' '}
			<span className="text-ink-2">git</span>. A free Helius RPC key is enough; any Yellowstone gRPC
			makes it real time.
		</p>
		<ol>
			<Step n="01" title="Clone the repo">
				<Command>{`git clone ${REPO} && cd dbc-radar`}</Command>
			</Step>
			<Step n="02" title="Install">
				<Command>bun run setup</Command>
				<span className="text-body-s text-ink-3">
					Installs dependencies and creates the env file and the <code>data/</code> folder.
				</span>
			</Step>
			<Step n="03" title="Start indexer + web">
				<Command>bun dev</Command>
			</Step>
			<Step n="04" title="Paste your provider key">
				<Command prompt={false}>http://localhost:3100/dbc-radar/settings</Command>
				<span className="text-body-s text-ink-3">
					Open it, paste a gRPC endpoint + token or an RPC URL, press Save &amp; connect. It
					reconnects in place, no restart.
				</span>
			</Step>
		</ol>
		<div className="mt-2 flex flex-col gap-1.5 border border-line-soft px-4 py-3 text-body-s leading-[1.55] text-ink-3">
			<span className="label text-ink-2">Self-hosting with Docker</span>
			<span>
				The images are public (<code className="text-ink-2">ghcr.io/pep3m/dbc-radar</code>, see the{' '}
				<ExternalLink href={`${REPO}#readme`}>README</ExternalLink>). Leave{' '}
				<code className="text-ink-2">ALLOW_SETTINGS</code> unset (or <code>1</code>) to keep this
				panel editable: it only accepts changes from localhost or private networks. Or configure the
				provider with env vars and set it to <code>0</code>.
			</span>
		</div>
	</section>
)
