import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../../components/ui/Icon'
import { ImmersiveTransport } from './ImmersiveTransport'
import { playbackTime } from './shotTimeline'

export function ReplayControls({ min = 0, max, position, positionLabel, shotDuration, shotTimeline = false, loopEnabled, onToggleLoop, markers = [], selected, seek, actions, status, ...transport }: {
  positionLabel?: string; shotDuration?: number; shotTimeline?: boolean; loopEnabled?: boolean; onToggleLoop?: () => void; min?: number; max: number; position: number; markers?: number[]; selected?: number
  seek: (ms: number) => void; actions?: ReactNode; status?: ReactNode
} & Omit<Parameters<typeof ImmersiveTransport>[0], 'shots'>) {
  const end = Math.max(min + 1, max)
  const current = Math.max(min, Math.min(end, position))
  const [scrub, setScrub] = useState<number>()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const value = scrub ?? current
  return <div className="replay-overlay-content">
    {positionLabel && <div className="replay-clip-status">
      <span><strong>{positionLabel}</strong>{shotDuration !== undefined && <small>{playbackTime(shotDuration)} shot</small>}</span>
      {onToggleLoop && <button type="button" className="replay-sequence-control" aria-label="Loop shot"
        aria-pressed={loopEnabled} onClick={onToggleLoop}>{loopEnabled ? 'Looping shot' : 'Continuous'}</button>}
    </div>}
    <label className="replay-playback-timeline">
      <span className="replay-time">
        <span>{shotTimeline ? 'Shot timeline' : 'Full replay'}</span>
        <span>{playbackTime(value - min)} / {playbackTime(max - min)}</span>
      </span>
      <span className="replay-timeline-track">
        {markers.map((mark, index) => <i key={index} data-active={index === selected}
          style={{ left: `${100 * (mark - min) / (end - min)}%` }} />)}
      </span>
      <input type="range" min={min} max={end} step={100} value={Math.max(min, Math.min(end, value))}
        aria-label={shotTimeline ? 'Shot playback timeline' : 'Full replay timeline'}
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

export function ReplayOptions({ children, label = 'Playback options' }: { children: ReactNode; label?: string }) {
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
    <button ref={trigger} type="button" className="replay-media-icon" aria-label={label}
      aria-expanded={open} onClick={() => setOpen(value => !value)}><Icon name="more" /></button>
    {open && <div className="replay-options-panel">{children}</div>}
  </div>
}
