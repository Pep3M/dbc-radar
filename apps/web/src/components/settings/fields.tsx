'use client'

import { type ReactNode, useEffect, useId, useRef, useState } from 'react'

const cx = (...classes: (string | false | null | undefined)[]) => classes.filter(Boolean).join(' ')

/** Editable value of one setting: typed text, or an explicit "clear it" (sends null). */
export type FieldState = { value: string; clear: boolean }
export const EMPTY_FIELD: FieldState = { value: '', clear: false }

/** Omitted = keep, null = clear, string = set. */
export const fieldInput = (f: FieldState) => (f.clear ? null : f.value.trim() || undefined)

const inputClass = (error: boolean, disabled: boolean) =>
	cx(
		'min-w-0 flex-1 border bg-bg-2 px-3 py-2.5 font-mono text-data text-ink placeholder:text-ink-3 focus:border-ink focus:outline-none',
		error ? 'border-sell' : 'border-line',
		disabled && 'hatch-ink opacity-70',
	)

/**
 * Labelled text input for one setting. Secret inputs are `type=password` with a show/hide
 * toggle and are never prefilled: the placeholder carries the hint of what is stored.
 */
export const SettingField = ({
	label,
	note,
	state,
	onChange,
	placeholder,
	secret,
	canClear,
	clearNote = 'Will be cleared on save: falls back to env / defaults',
	error,
	inputRef,
	type = 'url',
}: {
	label: string
	note?: ReactNode
	state: FieldState
	onChange: (next: FieldState) => void
	placeholder: string
	secret?: boolean
	/** Something is stored that the clear affordance can drop. */
	canClear?: boolean
	clearNote?: string
	error?: string | null
	inputRef?: React.Ref<HTMLInputElement>
	type?: 'url' | 'text'
}) => {
	const id = useId()
	const [shown, setShown] = useState(false)
	const describedBy = [note && `${id}-note`, error && `${id}-error`].filter(Boolean).join(' ')
	return (
		<div className="flex flex-col gap-1.5">
			<div className="flex items-baseline justify-between gap-3">
				<label htmlFor={id} className="label text-ink-2">
					{label}
				</label>
				{(canClear || state.clear) && (
					<button
						type="button"
						onClick={() => onChange({ value: '', clear: !state.clear })}
						className="font-mono text-[10px] tracking-[0.06em] text-ink-3 uppercase underline decoration-line underline-offset-[3px] hover:text-ink"
					>
						{state.clear ? 'Undo clear' : 'Clear'}
					</button>
				)}
			</div>
			<div className="flex">
				<input
					ref={inputRef}
					id={id}
					name={id}
					type={secret && !shown ? 'password' : type}
					value={state.value}
					onChange={(e) => onChange({ value: e.target.value, clear: false })}
					placeholder={state.clear ? clearNote : placeholder}
					disabled={state.clear}
					autoComplete="off"
					autoCapitalize="off"
					autoCorrect="off"
					spellCheck={false}
					aria-invalid={error ? true : undefined}
					aria-describedby={describedBy || undefined}
					className={inputClass(!!error, state.clear)}
					// Password managers would offer to save provider keys as site logins.
					data-1p-ignore
					data-lpignore="true"
				/>
				{secret && (
					<button
						type="button"
						onClick={() => setShown((s) => !s)}
						aria-pressed={shown}
						aria-label={shown ? `Hide ${label}` : `Show ${label}`}
						disabled={state.clear}
						className="w-[64px] shrink-0 border border-l-0 border-line font-mono text-[10px] tracking-[0.06em] text-ink-2 uppercase hover:bg-bg-2 hover:text-ink disabled:opacity-50"
					>
						{shown ? 'Hide' : 'Show'}
					</button>
				)}
			</div>
			{error && (
				<span id={`${id}-error`} className="font-mono text-data-s text-sell">
					▼ {error}
				</span>
			)}
			{note && (
				<span id={`${id}-note`} className="font-mono text-[10.5px] leading-[1.5] text-ink-3">
					{note}
				</span>
			)}
		</div>
	)
}

/** Copies `text` to the clipboard; the label flips to COPIED for a moment. */
export const CopyButton = ({ text, label = 'Copy' }: { text: string; label?: string }) => {
	const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
	useEffect(() => () => clearTimeout(timer.current), [])
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(text)
			setState('copied')
		} catch {
			setState('failed')
		}
		clearTimeout(timer.current)
		timer.current = setTimeout(() => setState('idle'), 1600)
	}
	return (
		<button
			type="button"
			onClick={copy}
			aria-label={`${label}: ${text}`}
			className={cx(
				'w-[72px] shrink-0 border-l border-line font-mono text-[10px] tracking-[0.06em] uppercase transition-colors hover:bg-bg-3',
				state === 'copied' ? 'text-signal' : state === 'failed' ? 'text-sell' : 'text-ink-2',
			)}
		>
			<span aria-live="polite">
				{state === 'copied' ? 'Copied' : state === 'failed' ? 'Failed' : label}
			</span>
		</button>
	)
}

/** One shell command in a mono box with a copy button. */
export const Command = ({ children, prompt = true }: { children: string; prompt?: boolean }) => (
	<div className="flex min-w-0 items-stretch border border-line bg-bg-2">
		<code className="min-w-0 flex-1 overflow-x-auto px-3 py-2.5 font-mono text-data whitespace-pre text-ink select-all">
			{prompt && (
				<span aria-hidden="true" className="text-ink-3 select-none">
					${' '}
				</span>
			)}
			{children}
		</code>
		<CopyButton text={children} />
	</div>
)
