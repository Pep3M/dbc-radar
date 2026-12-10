import type { Metadata } from 'next'
import { SettingsView } from '@/components/settings/settings-view'

const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? ''

export const metadata: Metadata = {
	title: 'Connection',
	description:
		'Plug DBC Radar into your own Yellowstone gRPC or Solana RPC provider, or run your own copy with your key.',
	alternates: { canonical: `${basePath}/settings` },
}

export default function SettingsPage() {
	return <SettingsView />
}
