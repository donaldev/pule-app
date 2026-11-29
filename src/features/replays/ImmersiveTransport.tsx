import { Icon } from '../../components/ui/Icon'

export function ImmersiveTransport({ playing, ready, previous, next, toggle, replay, shots }: {
  playing: boolean; ready: boolean; previous?: () => void; next?: () => void
  toggle: () => void; replay: () => void; shots?: boolean
}) {
  return <div className="immersive-transport" data-shots={shots}>
    {shots && <button type="button" aria-label="Previous shot" disabled={!previous} onClick={previous}><Icon name="previous" /></button>}
    <button type="button" className="immersive-play" aria-label={playing ? 'Pause' : 'Play'} disabled={!ready} onClick={toggle}>
      <Icon name={playing ? 'pause' : 'play'} size={24} />
    </button>
    {shots && <button type="button" aria-label="Next shot" disabled={!next} onClick={next}><Icon name="next" /></button>}
    <button type="button" aria-label="Replay from start" disabled={!ready} onClick={replay}><Icon name="refresh" /></button>
  </div>
}
