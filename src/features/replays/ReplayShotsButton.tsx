import { Icon } from '../../components/ui/Icon'
import type { ReplayShotCounts } from './useReplayShotCounts'

export function ReplayShotsButton({ counts, canReview, frameNumber, onClick }: {
  counts?: ReplayShotCounts
  canReview: boolean
  frameNumber: number
  onClick: () => void
}) {
  if (!counts) return null
  const awaiting = canReview ? counts.awaiting : 0
  const label = `Frame ${frameNumber}: ${counts.watchable} ${counts.watchable === 1 ? 'shot' : 'shots'}${awaiting ? `, ${awaiting} awaiting review` : ''}`
  return <button type="button" className="replay-icon-action replay-shots-action" aria-label={label} onClick={onClick}>
    <span><Icon name="target" size={18} />{counts.watchable}</span>
    {awaiting > 0 && <small>{awaiting} to review</small>}
  </button>
}
