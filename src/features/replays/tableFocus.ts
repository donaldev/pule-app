import { displaySize, sourceToDisplay, validCorners, type Point, type RecordingGeometry } from './recordingGeometry'

type Calibration = { corners: number[][]; width: number; height: number }
export const originalView = { x: 0, y: 0, scale: 1 }

export function tableRegion(calibration: Calibration, replay: RecordingGeometry): Point[] | null {
  const { corners, width, height } = calibration
  if (!Array.isArray(corners) || !corners.every(p => Array.isArray(p) && p.length === 2)
    || !validCorners(corners as Point[], width, height)) return null
  // The worker scales the encoded image without cropping and restores rotation metadata.
  if (Math.abs(replay.height * width / height - replay.width) > 2) return null
  const geometry = { width, height, rotation: replay.rotation }
  const display = displaySize(geometry)
  return (corners as Point[]).map(point => {
    const [x, y] = sourceToDisplay(point, geometry)
    return [(x + 0.5) / display.width, (y + 0.5) / display.height]
  })
}

export function focusTransform(points: Point[], width: number, height: number, aspect: number, context = 1.4) {
  const videoWidth = Math.min(width, height * aspect)
  const videoHeight = videoWidth / aspect
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y)
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys)
  // Leave room around the table for the cue and player approach.
  const scale = Math.max(1, Math.min(3, width / ((right - left) * videoWidth * context),
    height / ((bottom - top) * videoHeight * context)))
  const centre = (position: number, source: number, viewport: number) => {
    const limit = Math.max(0, (source * scale - viewport) / 2)
    return Math.max(-limit, Math.min(limit, (0.5 - position) * source * scale))
  }
  return { scale, x: centre((left + right) / 2, videoWidth, width), y: centre((top + bottom) / 2, videoHeight, height) }
}

export async function readReplayGeometry(url: string, signal: AbortSignal): Promise<RecordingGeometry | null> {
  const { Input, MP4, UrlSource } = await import('mediabunny')
  signal.throwIfAborted()
  const input = new Input({ formats: [MP4], source: new UrlSource(url, {
    maxCacheSize: 2 * 1024 * 1024, parallelism: 1, getRetryDelay: () => null,
    requestInit: { credentials: 'omit' },
  }) })
  const dispose = () => input.dispose()
  signal.addEventListener('abort', dispose, { once: true })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) return null
    const [width, height, rotation, flip, ratio] = await Promise.all([
      track.getCodedWidth(), track.getCodedHeight(), track.getRotation(), track.getFlip(), track.getPixelAspectRatio(),
    ])
    return !flip && ratio.num === ratio.den ? { width, height, rotation } : null
  } finally {
    signal.removeEventListener('abort', dispose)
    dispose()
  }
}
