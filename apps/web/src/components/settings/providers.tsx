'use client'

import type { ReactNode } from 'react'
import { ExternalLink } from '../ui'

/*
 * Where to get each value. Only formats we are sure of are spelled out; for gRPC hostnames
 * (which vary by region and plan) the copy points at the provider's dashboard instead.
 */

export type ProviderHelp = {
	name: string
	href: string
	/** Price note: "free tier", "paid". */
	plan?: string
	body: ReactNode
	/** Value to drop into the input ("use template"), e.g. a URL with the key placeholder. */
	template?: string
}

const Mono = ({ children }: { children: ReactNode }) => (
	<code className="font-mono break-all text-ink-2">{children}</code>
)

export const GRPC_PROVIDERS: ProviderHelp[] = [
	{
		name: 'Helius LaserStream',
		href: 'https://www.helius.dev',
		plan: 'paid',
		body: (
			<>
				Yellowstone-compatible gRPC. Copy the LaserStream endpoint for your region from the
				dashboard; the token is your Helius API key.
			</>
		),
	},
	{
		name: 'Triton One',
		href: 'https://triton.one',
		plan: 'paid',
		body: <>Dragon&apos;s Mouth (Yellowstone gRPC). Copy the gRPC endpoint and x-token.</>,
	},
	{
		name: 'QuickNode',
		href: 'https://www.quicknode.com',
		plan: 'add-on',
		body: (
			<>
				Enable the Yellowstone gRPC add-on on a Solana mainnet endpoint, then copy its gRPC endpoint
				and token from the endpoint dashboard.
			</>
		),
	},
	{
		name: 'Shyft',
		href: 'https://shyft.to',
		plan: 'paid',
		body: <>Copy the gRPC endpoint and x-token from your Shyft dashboard.</>,
	},
	{
		name: 'Solami',
		href: 'https://solami.dev',
		body: (
			<>
				Endpoint <Mono>https://grpc.solami.dev</Mono>, token = your Solami API key.
			</>
		),
		template: 'https://grpc.solami.dev',
	},
]

export const RPC_PROVIDERS: ProviderHelp[] = [
	{
		name: 'Helius',
		href: 'https://www.helius.dev',
		plan: 'free tier',
		body: (
			<>
				<Mono>https://mainnet.helius-rpc.com/?api-key=KEY</Mono>. WebSocket is derived
				automatically. Supports DAS, so holder counts work too.
			</>
		),
		template: 'https://mainnet.helius-rpc.com/?api-key=',
	},
	{
		name: 'QuickNode',
		href: 'https://www.quicknode.com',
		plan: 'free tier',
		body: (
			<>
				The HTTP URL carries the key in its path: copy it as is. The WSS URL is the same with{' '}
				<Mono>wss://</Mono>.
			</>
		),
	},
	{
		name: 'Triton One',
		href: 'https://triton.one',
		plan: 'paid',
		body: <>Copy the HTTPS and WSS endpoints from your dashboard (the token is in the URL).</>,
	},
	{
		name: 'Public RPC',
		href: 'https://solana.com/docs/references/clusters',
		plan: 'no key',
		body: (
			<>
				Leave the URL empty to use <Mono>api.mainnet-beta.solana.com</Mono>: rate limited, so the
				radar misses transactions.
			</>
		),
	},
]

/** Compact provider list under a form block. `onTemplate` fills the input. */
export const ProviderList = ({
	providers,
	onTemplate,
}: {
	providers: ProviderHelp[]
	onTemplate?: (value: string) => void
}) => (
	<details className="group border border-line-soft">
		<summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 font-mono text-[10.5px] tracking-[0.06em] text-ink-2 uppercase hover:bg-bg-2 [&::-webkit-details-marker]:hidden">
			Where to get one
			<span aria-hidden="true" className="text-ink-3 transition-transform group-open:rotate-90">
				›
			</span>
		</summary>
		<ul className="border-t border-line-soft">
			{providers.map((p) => (
				<li
					key={p.name}
					className="flex flex-col gap-1 border-b border-line-soft px-3 py-2.5 last:border-b-0"
				>
					<span className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
						<ExternalLink href={p.href} className="text-body-s font-semibold text-ink">
							{p.name} ↗
						</ExternalLink>
						{p.plan && (
							<span className="font-mono text-[9.5px] tracking-[0.06em] text-ink-3 uppercase">
								{p.plan}
							</span>
						)}
						{p.template && onTemplate && (
							<button
								type="button"
								onClick={() => onTemplate(p.template as string)}
								className="ml-auto font-mono text-[10px] tracking-[0.06em] text-ink-2 uppercase underline decoration-line underline-offset-[3px] hover:text-ink"
							>
								Use template
							</button>
						)}
					</span>
					<span className="text-body-s leading-[1.5] text-ink-3">{p.body}</span>
				</li>
			))}
		</ul>
	</details>
)
