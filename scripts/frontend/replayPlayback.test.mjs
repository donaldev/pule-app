import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const source = await readFile(new URL('../../src/features/replays/replayPlayback.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } }).outputText
const { createReplayPlayback } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'))
const tick = () => new Promise(resolve => setImmediate(resolve))
globalThis.requestAnimationFrame = () => 1
globalThis.cancelAnimationFrame = () => {}

class Video extends EventTarget {
  duration = 30
  paused = true
  seeking = false
  error = null
  buffered = { length: 0 }
  positions = []
  loads = []
  position = 0
  get currentTime() { return this.position }
  set currentTime(value) {
    this.position = value
    this.positions.push(value)
    this.seeking = true
    this.emit('seeking')
  }
  set src(url) { this.loads.push(url); this.position = 0; this.seeking = false; this.error = null }
  pause() { if (!this.paused) { this.paused = true; this.emit('pause') } }
  async play() { this.paused = false; this.emit('play') }
  removeAttribute() {}
  load() {}
  emit(event) { this.dispatchEvent(new Event(event)) }
  seeked() { this.seeking = false; this.emit('seeked') }
  interrupt(code) { this.error = { code }; this.pause(); this.emit('error') }
}
async function start(t) {
  const video = new Video()
  const states = []
  let signs = 0
  const controller = createReplayPlayback(video, async () => `signed-${++signs}`, 300_000, state => states.push(state))
  t.after(() => controller.destroy())
  await tick()
  video.emit('loadedmetadata')
  return { video, states, controller }
}

test('paused editor scrubs coalesce, and navigation waits for the current seek', async t => {
  const { video, controller } = await start(t)
  for (let i = 0; i < 80; i++) controller.seek(1000+i*10, undefined, true)
  await new Promise(resolve => setTimeout(resolve, 100))
  assert.deepEqual(video.positions, [1.79])
  controller.seek(5000, 6000)
  controller.seek(7000, 8000)
  video.seeked()
  assert.deepEqual(video.positions, [1.79, 7])
  assert.equal(video.paused, false)
  assert.deepEqual(video.loads, ['signed-1'])
})

test('one media recovery restores position and bounded playback, then manual retry remains available', async t => {
  const { video, states, controller } = await start(t)
  controller.seek(9000, 14000)
  video.seeked()
  video.position = 11.2
  video.emit('timeupdate')
  video.interrupt(2)
  await tick()
  video.emit('loadedmetadata')
  assert.equal(video.currentTime, 11.2)
  assert.equal(video.paused, false)
  video.seeked()
  video.position = 14.05
  video.emit('timeupdate')
  assert.equal(video.paused, true)
  assert.equal(video.currentTime, 14)
  video.seeked()
  video.interrupt(3)
  await tick()
  assert.match(states.at(-1).error, /decode/)
  assert.deepEqual(video.loads, ['signed-1', 'signed-2'])
  controller.retry()
  await tick()
  video.emit('loadedmetadata')
  assert.equal(video.currentTime, 14)
  assert.equal(video.paused, true)
})

test('a near-expiry unbuffered seek refreshes once and restores the latest paused target', async t => {
  const { video, controller } = await start(t)
  const clock = Date.now
  Date.now = () => clock() + 290_000
  t.after(() => { Date.now = clock })
  controller.seek(12_000)
  controller.seek(18_000)
  await tick()
  video.emit('loadedmetadata')
  assert.deepEqual(video.loads, ['signed-1', 'signed-2'])
  assert.equal(video.currentTime, 18)
  assert.equal(video.paused, true)
})

test('review loops at saved bounds and manual pause or another seek ends the loop', async t => {
  const { video, controller } = await start(t)
  controller.seek(4000, 6000, false, 4000)
  video.seeked()
  video.position = 6.03
  video.emit('timeupdate')
  assert.equal(video.currentTime, 4)
  assert.equal(video.paused, false)
  video.seeked()
  video.position = 5
  controller.toggle({ start: 4000, end: 6000 }, true)
  assert.equal(video.paused, true)
  controller.toggle({ start: 4000, end: 6000 }, true)
  assert.equal(video.currentTime, 5)
  video.seeked()
  video.position = 6
  video.emit('timeupdate')
  assert.equal(video.currentTime, 4)
  video.seeked()
  controller.seek(28_000, 30_000, false, 28_000)
  video.seeked()
  video.position = 30
  video.pause()
  video.emit('ended')
  assert.equal(video.currentTime, 28)
  video.seeked()
  controller.seek(7000, 8000)
  video.seeked()
  video.position = 8
  video.emit('timeupdate')
  assert.equal(video.paused, true)
  assert.equal(video.currentTime, 8)
  assert.deepEqual(video.loads, ['signed-1'])
})

test('a blocked review autoplay offers manual Play without refreshing the signed URL', async t => {
  const { video, controller, states } = await start(t)
  video.play = async () => { throw new DOMException('User gesture required', 'NotAllowedError') }
  controller.seek(2000, 3000, false, 2000)
  video.seeked()
  await tick()
  assert.match(states.at(-1).message, /Tap Play/)
  assert.equal(states.at(-1).ready, true)
  assert.equal(states.at(-1).playing, false)
  video.play = Video.prototype.play
  controller.toggle({ start: 2000, end: 3000 }, true)
  assert.equal(states.at(-1).message, '')
  assert.equal(states.at(-1).playing, true)
  assert.deepEqual(video.loads, ['signed-1'])
})

test('Table Focus maps clockwise quarter-turns, preserves table context and falls back for invalid geometry', async () => {
  const moduleUrl = async (file, replacements = []) => {
    let text = await readFile(new URL('../../src/features/replays/' + file, import.meta.url), 'utf8')
    for (const [from, to] of replacements) text = text.replace(from, to)
    const { outputText } = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } })
    return 'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64')
  }
  const geometry = await moduleUrl('recordingGeometry.ts')
  const { tableRegion, focusTransform } = await import(await moduleUrl('tableFocus.ts', [['./recordingGeometry', geometry]]))
  const calibration = { width: 1280, height: 720, corners: [[240, 196], [1040, 196], [1040, 540], [200, 540]] }
  const replay = { width: 1706, height: 960, rotation: 0 }
  const normal = tableRegion(calibration, replay)
  for (const rotation of [90, 180, 270]) {
    const rotated = tableRegion(calibration, { ...replay, rotation })
    const [x, y] = normal[0]
    const [u, v] = rotated[0]
    const [a, b] = rotation === 90 ? [1-y, x] : rotation === 180 ? [1-x, 1-y] : [y, 1-x]
    assert.ok(Math.abs(a-u) < 1e-9 && Math.abs(b-v) < 1e-9)
  }
  assert.equal(tableRegion(calibration, { ...replay, width: 960 }), null)
  assert.equal(tableRegion({ ...calibration, corners: [[20, 20]] }, replay), null)
  const width = 390, height = 490, aspect = 720/1280
  const rotated = tableRegion(calibration, { ...replay, rotation: 90 })
  const { scale, x, y } = focusTransform(rotated, width, height, aspect)
  assert.ok(scale > 1)
  for (const [u,v] of rotated) {
    assert.ok(Math.abs((u-0.5) * height * aspect * scale + x) < width/2)
    assert.ok(Math.abs((v-0.5) * height * scale + y) < height/2)
  }
})

test('bounded playback advances continuously on the same source and respects a changed loop preference', async t => {
  const { video, controller } = await start(t)
  let transitions = 0
  controller.seek(1000, 3000, false, undefined, () => {
    transitions++
    controller.seek(5000, 7000)
  })
  video.seeked()
  video.position = 3
  video.emit('timeupdate')
  assert.equal(transitions, 1)
  assert.equal(video.currentTime, 5)
  assert.equal(video.paused, false)
  video.seeked()
  controller.setLoop(5000)
  controller.scrubPlayback(6500)
  await new Promise(resolve => setTimeout(resolve, 100))
  assert.equal(video.currentTime, 6.5)
  assert.equal(video.paused, false)
  video.seeked()
  video.position = 7
  video.emit('timeupdate')
  assert.equal(video.currentTime, 5)
  video.seeked()
  controller.setLoop()
  video.position = 7
  video.emit('timeupdate')
  assert.equal(video.paused, true)
  assert.equal(video.currentTime, 7)
  assert.deepEqual(video.loads, ['signed-1'])
})
