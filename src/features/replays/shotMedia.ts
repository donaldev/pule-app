import { BlobSource, CanvasSink, Conversion, EncodedPacketSink, Input, MP4, Mp4OutputFormat, Output, StreamTarget, UrlSource } from 'mediabunny'
import type { ShotBounds } from './shotTimeline'

function openReplay(url: string) {
  return new Input({ formats: [MP4], source: new UrlSource(url, {
    maxCacheSize: 8 * 1024 * 1024, parallelism: 1, getRetryDelay: () => null,
    requestInit: { credentials: 'omit' },
  }) })
}

class ShotExportError extends Error {}

export async function extractShot(url: string, bounds: ShotBounds, signal: AbortSignal) {
  signal.throwIfAborted()
  const input = openReplay(url)
  const pageSize = 1024 * 1024
  const limit = 64 * pageSize
  const pages: Uint8Array<ArrayBuffer>[] = []
  let bytes = 0
  const target = new StreamTarget(new WritableStream({
    write({ data, position }) {
      if (position + data.byteLength > limit) {
        throw new ShotExportError('This shot is too large to save here. Try trimming it or download the full replay.')
      }
      // A regular MP4 patches the mdat header after writing the samples.
      for (let cursor = 0; cursor < data.byteLength;) {
        const offset = position + cursor
        const page = Math.floor(offset / pageSize)
        const slot = offset % pageSize
        const count = Math.min(pageSize - slot, data.byteLength - cursor)
        pages[page] ??= new Uint8Array(pageSize)
        pages[page].set(data.subarray(cursor, cursor + count), slot)
        cursor += count
      }
      bytes = Math.max(bytes, position + data.byteLength)
    },
  }))
  // Finalize the movie and track tables for offline galleries and sharing.
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target })
  let conversion: Conversion | undefined
  function cancel() {
    if (conversion) void conversion.cancel().catch(() => {})
    input.dispose()
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const sourceVideo = await input.getPrimaryVideoTrack()
    const sourceAudio = await input.getPrimaryAudioTrack()
    if (!sourceVideo) throw new ShotExportError('The replay has no exportable video track.')
    const start = bounds.start / 1000
    const end = bounds.end / 1000
    const endKeyframe = await new EncodedPacketSink(sourceVideo).getKeyPacket(end, { verifyKeyPackets: true })
    // Copying a partial final GOP can discard frames that depend on a reference
    // beyond the trim. A complete GOP can retain its original encoded packets.
    const copyEnd = (endKeyframe && Math.abs(endKeyframe.timestamp - end) < 0.000001)
      || end >= await sourceVideo.computeDuration()
    signal.throwIfAborted()
    conversion = await Conversion.init({
      input, output, tracks: 'primary', trim: { start, end },
      video: { codec: 'avc', forceTranscode: !copyEnd }, audio: { codec: 'aac' },
      copy: { boundaryPolicy: 'shrink', boundaryTolerance: 0 }, tags: {}, showWarnings: false,
    })
    signal.throwIfAborted()
    if (!conversion.isValid || conversion.discardedTracks.length > 0) {
      throw new ShotExportError('This browser cannot export this shot. Try another browser or download the full replay.')
    }
    await conversion.execute()
    signal.throwIfAborted()
    const clip = new Blob(pages.map((page, index) => page.subarray(0, Math.min(pageSize, bytes - index * pageSize))),
      { type: 'video/mp4' })
    const exported = new Input({ source: new BlobSource(clip), formats: [MP4] })
    try {
      const video = await exported.getPrimaryVideoTrack()
      const audio = await exported.getPrimaryAudioTrack()
      if (!video || !(await video.computeDuration() > 0)) {
        throw new ShotExportError('The selected bounds contain no exportable video. Try a slightly longer clip.')
      }
      if (sourceAudio && (!audio || !(await audio.computeDuration() > 0))) {
        throw new ShotExportError('The selected bounds contain no exportable audio. Try a slightly longer clip.')
      }
    } finally {
      exported.dispose()
    }
    signal.throwIfAborted()
    return clip
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof ShotExportError) throw error
    throw Error('Could not export this shot. Check your connection or try another browser.', { cause: error })
  } finally {
    input.dispose()
    signal.removeEventListener('abort', cancel)
  }
}

export async function openShotThumbnails(url: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const input = openReplay(url)
  const dispose = () => input.dispose()
  signal.addEventListener('abort', dispose, { once: true })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track || !await track.canDecode()) throw Error('Thumbnail decoding unavailable')
    const sink = new CanvasSink(track, { width: 192, height: 108, fit: 'cover', poolSize: 1 })
    return {
      async get(ms: number) {
        const frame = await sink.getCanvas(ms / 1000)
        if (!frame) return
        const { canvas } = frame
        if ('toDataURL' in canvas) return canvas.toDataURL('image/jpeg', .72)
        // CanvasSink uses an OffscreenCanvas where available.
        const copy = document.createElement('canvas')
        copy.width = canvas.width
        copy.height = canvas.height
        copy.getContext('2d')?.drawImage(canvas, 0, 0)
        return copy.toDataURL('image/jpeg', .72)
      },
    }
  } catch (error) {
    dispose()
    signal.removeEventListener('abort', dispose)
    throw error
  }
}
