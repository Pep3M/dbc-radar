// Prepares a local dev environment: dependencies, apps/indexer/.env and the data dir.
// Safe to re-run: it never overwrites an existing .env. Provider keys are pasted in the browser
// (Connection page) or set in apps/indexer/.env.
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const envPath = join(root, 'apps/indexer/.env')
const examplePath = join(root, 'apps/indexer/.env.example')

const bold = (s: string) => `\x1b[1m${s}\x1b[0m`
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`
const ok = (s: string) => console.log(`\x1b[32m✔\x1b[0m ${s}`)
const warn = (s: string) => console.log(`\x1b[33m!\x1b[0m ${s}`)
const step = (s: string) => console.log(`\n${bold(s)}`)

console.log(bold('DBC Radar · dev setup'))

step('1. Dependencies')
const [major, minor] = Bun.version.split('.').map(Number)
if (major < 1 || (major === 1 && minor < 2))
	warn(`Bun ${Bun.version} detected; 1.2+ is recommended`)
else ok(`Bun ${Bun.version}`)
const install = Bun.spawnSync([process.execPath, 'install'], {
	cwd: root,
	stdio: ['inherit', 'inherit', 'inherit'],
})
if (install.exitCode !== 0) process.exit(install.exitCode ?? 1)
ok('Dependencies installed')

step('2. Indexer environment (apps/indexer/.env)')
let env = existsSync(envPath) ? await Bun.file(envPath).text() : await Bun.file(examplePath).text()
if (existsSync(envPath)) ok('apps/indexer/.env already exists')
else ok('Created apps/indexer/.env from .env.example')

const configured = (name: string) =>
	new RegExp(`^${name}=\\S+`, 'm').test(env) || Boolean(process.env[name])
if (configured('GRPC_URL') || configured('SOLAMI_API_KEY'))
	ok('A gRPC provider is configured in apps/indexer/.env')
else if (configured('RPC_URL')) ok('A custom Solana RPC is configured in apps/indexer/.env')
else
	console.log(
		dim(
			'  No provider key needed here: paste it in the browser, in the Connection page.\n  Until then the indexer runs on the free public Solana RPC (lossy, rate limited).',
		),
	)
await Bun.write(envPath, env)

step('3. Data directory')
mkdirSync(join(root, 'data'), { recursive: true })
ok('data/ ready (SQLite lives in data/radar.sqlite)')

console.log(`
${bold('All set.')} Start everything with:

  ${bold('bun dev')}          indexer on :4000 + web on http://localhost:3100/dbc-radar

Then plug in your own provider (Helius, Triton, QuickNode, Shyft, Solami…) at:

  ${bold('http://localhost:3100/dbc-radar/settings')}

${dim('Other variables (endpoints, ports, DB path) are documented in apps/indexer/.env.example')}`)
