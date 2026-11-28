import { Icon } from '../../components/ui/Icon'

export function ImmersiveTransport({ playing, ready, previous, next, toggle, replay, position }: {
  playing: boolean; ready: boolean; previous?: () => void; next?: () => void
  toggle: () => void; replay: () => void; position?: string
}) {
  return <div className="immersive-transport">
    {position && <span className="immersive-position">{position}</span>}
    {position && <button type="button" aria-label="Previous shot" disabled={!previous} onClick={previous}><Icon name="previous" /></button>}
    <button type="button" className="immersive-play" aria-label={playing ? 'Pause' : 'Play'} disabled={!ready} onClick={toggle}>
      <Icon name={playing ? 'pause' : 'play'} size={24} />
    </button>
    {position && <button type="button" aria-label="Next shot" disabled={!next} onClick={next}><Icon name="next" /></button>}
    <button type="button" aria-label="Replay from start" disabled={!ready} onClick={replay}><Icon name="refresh" /></button>
  </div>
}
