import { createAlerts } from './alerts'
import { startServer } from './api/server'
import { config } from './config'
import { createConfigStore } from './dbc-configs'
import { createEnricher } from './enrich'
import { createIngestor } from './ingest'
import { createMetrics } from './metrics'
import { createPriceFeed } from './prices'
import { createProviders } from './providers'
import { createRetention } from './retention'
import { createRiskWatcher } from './risk-watch'
import { openDb } from './store/db'
import { telemetry } from './telemetry'

const db = openDb(config.dbPath)
const backfillUsd = db.query(`
	UPDATE trades SET usd_amount = quote_amount * $usd
	WHERE usd_amount IS NULL AND pool IN (SELECT pool FROM pools WHERE quote_mint = $mint)
`)
const prices = createPriceFeed((mint, usd) => {
	const { changes } = backfillUsd.run({ mint, usd })
	if (changes > 0) console.log(`[prices] backfilled USD for ${changes} trades quoted in ${mint}`)
})
await prices.ready
// Price every quote mint already in the DB so trades stored without USD get backfilled.
for (const { quote_mint } of db
	.query<{ quote_mint: string }, []>(
		'SELECT DISTINCT quote_mint FROM pools WHERE quote_mint IS NOT NULL',
	)
	.all()) {
	prices.quoteToUsd(quote_mint, 0)
}
const providers = createProviders(db)
const configs = createConfigStore(db, providers.rpcUrl)
configs.start()
const metrics = createMetrics(db, prices, configs)
let risk: ReturnType<typeof createRiskWatcher> | null = null
const ingestor = createIngestor(db, prices, (pool) => risk?.creatorSold(pool))
risk = createRiskWatcher(metrics, ingestor.publish)
risk.start()
const alerts = createAlerts(db, metrics, ingestor.publish)
ingestor.subscribe(alerts.onEvent, true)
console.log(`[alerts] ${alerts.describe()}`)
await alerts.start()
const enricher = createEnricher(db, providers.enrichBackend)
const retention = createRetention(db)
retention.start()
enricher.start()

// The API comes up first: a dead or slow provider must not keep the dashboard (and the
// settings page that fixes it) offline.
const server = startServer({
	port: config.port,
	providers,
	components: { enricher: enricher.stats, configs: configs.stats },
	metrics,
	ingestor,
	alerts,
})
console.log(`[indexer] API listening on http://localhost:${server.port}`)

await providers.start({
	onTx(tx) {
		try {
			const events = ingestor.handle(tx)
			telemetry.grpcTx(tx.signature, tx.slot, tx.receivedAt, events > 0)
		} catch (error) {
			console.error(`[indexer] failed to ingest ${tx.signature}`, error)
		}
	},
	onBlur: enricher.handleBlur,
})

const shutdown = async () => {
	await providers.stop()
	prices.stop()
	configs.stop()
	risk.stop()
	alerts.stop()
	enricher.stop()
	retention.stop()
	server.stop()
	db.close()
	process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
