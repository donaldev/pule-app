import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../../components/ui/Icon'
import { ImmersiveTransport } from './ImmersiveTransport'
import { playbackTime } from './shotTimeline'

export function ReplayControls({ min = 0, max, position, positionLabel, markers = [], selected, seek, actions, status, ...transport }: {
  positionLabel?: string; min?: number; max: number; position: number; markers?: number[]; selected?: number
  seek: (ms: number) => void; actions?: ReactNode; status?: ReactNode
} & Omit<Parameters<typeof ImmersiveTransport>[0], 'shots'>) {
  const end = Math.max(min + 1, max)
  const current = Math.max(min, Math.min(end, position))
  const [scrub, setScrub] = useState<number>()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const value = scrub ?? current
  return <div className="replay-overlay-content">
    <label className="replay-playback-timeline">
      <span className="replay-time"><span>{playbackTime(value - min)}</span>{positionLabel && <strong>{positionLabel}</strong>}<span>{playbackTime(max - min)}</span></span>
      <span className="replay-timeline-track">
        {markers.map((mark, index) => <i key={index} data-active={index === selected}
          style={{ left: `${100 * (mark - min) / (end - min)}%` }} />)}
      </span>
      <input type="range" min={min} max={end} step={100} value={Math.max(min, Math.min(end, value))}
        aria-label={positionLabel ? 'Shot playback timeline' : 'Replay timeline'}
        aria-valuetext={playbackTime(value - min)} disabled={!transport.ready}
        onChange={event => {
          const ms = event.currentTarget.valueAsNumber
          setScrub(ms)
          clearTimeout(timer.current)
          timer.current = setTimeout(() => setScrub(undefined), 300)
          seek(ms)
        }} />
    </label>
    <div className="replay-control-row">
      <ImmersiveTransport {...transport} shots={!!positionLabel} />
      {actions && <div className="replay-quick-actions">{actions}</div>}
    </div>
    {status}
  </div>
}

export function ReplayOptions({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  return <div className="replay-options"
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}
    onKeyDown={event => {
      if (event.key === 'Escape' && open) {
        event.stopPropagation()
        event.preventDefault()
        setOpen(false)
        trigger.current?.focus()
      }
    }}>
    <button ref={trigger} type="button" className="replay-media-icon" aria-label="Playback options"
      aria-expanded={open} onClick={() => setOpen(value => !value)}><Icon name="more" /></button>
    {open && <div className="replay-options-panel">{children}</div>}
  </div>
}
