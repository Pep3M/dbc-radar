import { isIP } from 'node:net'

/** Loopback, private (RFC 1918), link-local and unique-local addresses, IPv4-mapped included. */
export const isPrivateAddress = (raw: string) => {
	const ip = raw
		.trim()
		.toLowerCase()
		.replace(/^\[|\]$/g, '')
	const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip
	if (isIP(v4) === 4) {
		const [a, b] = v4.split('.').map(Number)
		return (
			a === 127 ||
			a === 10 ||
			(a === 172 && b >= 16 && b <= 31) ||
			(a === 192 && b === 168) ||
			(a === 169 && b === 254) ||
			a === 0
		)
	}
	if (isIP(ip) === 6) return ip === '::1' || /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip)
	return false
}

/** Hostnames a server-side fetch of creator-controlled URLs must not reach. */
export const isInternalHost = (hostname: string) =>
	hostname === 'localhost' || hostname.endsWith('.localhost') || isPrivateAddress(hostname)

const SECRET_PARAM = /key|token|secret|auth|pass|sig/i
// Long alphanumeric path segments are how QuickNode, Alchemy, GetBlock… embed the key.
const SECRET_SEGMENT = /^[A-Za-z0-9_-]{20,}$/

/** URL with api-key-like query params and key-looking path segments replaced by `***`. */
export const maskUrl = (value: string) => {
	try {
		const url = new URL(value)
		url.username = ''
		url.password = ''
		url.pathname = url.pathname
			.split('/')
			.map((s) => (SECRET_SEGMENT.test(s) ? '***' : s))
			.join('/')
		for (const key of [...url.searchParams.keys()])
			if (SECRET_PARAM.test(key)) url.searchParams.set(key, '***')
		return url.toString().replace(/%2A%2A%2A/g, '***')
	} catch {
		return '***'
	}
}

export const hostOf = (value: string | null) => {
	if (!value) return null
	try {
		return new URL(value).hostname
	} catch {
		return null
	}
}

export const hint = (secret: string | null) => (secret ? secret.slice(-4) : null)

/** Error text safe to log or return: known secrets removed, URLs masked. */
export const redact = (text: string, secrets: (string | null | undefined)[]) => {
	let out = text
	for (const secret of secrets)
		if (secret && secret.length >= 4) out = out.replaceAll(secret, '***')
	return out.replace(/\b(?:https?|wss?):\/\/[^\s'"<>]+/g, (url) => maskUrl(url))
}
