import type { Ref } from 'react'
import { Icon } from '../../components/ui/Icon'
import { playbackTime } from './shotTimeline'

export function ShotThumbnail({ image, duration, tileRef }: {
  image?: string; duration: number; tileRef?: Ref<HTMLSpanElement>
}) {
  return <span className="shot-tile-image shot-thumbnail" ref={tileRef}>
    {image && <img src={image} alt="" />}
    <span className="shot-thumbnail-play"><Icon name="play" size={19} /></span>
    <span className="shot-thumbnail-duration">{playbackTime(duration)}</span>
  </span>
}
