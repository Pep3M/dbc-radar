import { config } from './config'
import type { Db } from './store/db'

const BATCH = 10_000
const BUSY_MS = 1_000
const IDLE_MS = 60 * 60_000
const DAY_MS = 86_400_000
// Pages handed back to the OS per tick once the purge is done (4 KiB each).
const VACUUM_PAGES = 5_000

/**
 * Keeps the database bounded: pools with no activity for RETENTION_DAYS are dropped with their
 * trades, orphaned token rows and old alerts. Trades go in small batches because bun:sqlite
 * blocks the event loop while a statement runs; a multi-million row DELETE would freeze the API.
 */
export const createRetention = (db: Db) => {
	const days = config.retentionDays
	const stats = { tradesDeleted: 0, poolsDeleted: 0 }
	let timer: ReturnType<typeof setTimeout> | undefined
	let stopped = false

	const stale = 'p.last_trade_at < $cut OR (p.last_trade_at IS NULL AND p.first_seen_at < $cut)'
	const deleteTrades = db.query(`
		DELETE FROM trades WHERE rowid IN (
			SELECT t.rowid FROM pools p JOIN trades t ON t.pool = p.pool WHERE ${stale} LIMIT ${BATCH}
		)
	`)
	const deletePools = db.query(`DELETE FROM pools AS p WHERE ${stale}`)
	const deleteTokens = db.query(`
		DELETE FROM tokens WHERE mint NOT IN (
			SELECT base_mint FROM pools WHERE base_mint IS NOT NULL
			UNION SELECT quote_mint FROM pools WHERE quote_mint IS NOT NULL
		)
	`)
	// Alerts double as the dedupe log, so they outlive the pools they mention.
	const deleteAlerts = db.query('DELETE FROM alerts WHERE ts < $cut')
	const incrementalVacuum = db.query(`PRAGMA incremental_vacuum(${VACUUM_PAGES})`)
	const freePages = db.query<{ freelist_count: number }, []>('PRAGMA freelist_count')
	const autoVacuum = db.query<{ auto_vacuum: number }, []>('PRAGMA auto_vacuum')

	const tick = () => {
		if (stopped) return
		let busy = false
		try {
			const cut = Date.now() - days * DAY_MS
			const { changes } = deleteTrades.run({ cut })
			stats.tradesDeleted += changes
			if (changes > 0) {
				busy = true
				if (stats.tradesDeleted % 500_000 < BATCH)
					console.log(`[retention] ${stats.tradesDeleted} old trades deleted so far`)
			} else {
				const pools = deletePools.run({ cut }).changes
				if (pools > 0) {
					stats.poolsDeleted += pools
					const tokens = deleteTokens.run().changes
					console.log(
						`[retention] dropped ${pools} pools idle for ${days}+ days, ${stats.tradesDeleted} trades, ${tokens} tokens`,
					)
				}
				deleteAlerts.run({ cut: Date.now() - Math.max(days, 30) * DAY_MS })
				// 2 = incremental. Databases created before this mode need one manual VACUUM to switch.
				if (autoVacuum.get()?.auto_vacuum === 2 && (freePages.get()?.freelist_count ?? 0) > 0) {
					incrementalVacuum.run()
					busy = (freePages.get()?.freelist_count ?? 0) > 0
				}
			}
		} catch (error) {
			console.warn('[retention]', (error as Error).message)
		}
		timer = setTimeout(tick, busy ? BUSY_MS : IDLE_MS)
	}

	return {
		stats,
		start() {
			if (!(days > 0)) {
				console.log('[retention] disabled (RETENTION_DAYS=0)')
				return
			}
			console.log(`[retention] keeping pools active in the last ${days} days`)
			timer = setTimeout(tick, 30_000)
		},
		stop() {
			stopped = true
			clearTimeout(timer)
		},
	}
}
