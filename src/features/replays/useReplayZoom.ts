import { useRef, useState } from 'react'
import type { PointerEvent } from 'react'

type Point = { x: number; y: number }
const initial = { scale: 1, x: 0, y: 0 }
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const clamp = (value: number, max: number) => Math.min(max, Math.max(-max, value))

export function useReplayZoom(aspect: number | undefined, navigate: (direction: number) => void, tap: () => void) {
  const [transform, setTransform] = useState(initial)
  const current = useRef(initial)
  const pointers = useRef(new Map<number, Point>())
  const start = useRef<Point | null>(null)
  const moved = useRef(false)
  const multi = useRef(false)

  function update(scale: number, x: number, y: number, surface: HTMLElement) {
    const { clientWidth: width, clientHeight: height } = surface
    const contentWidth = Math.min(width, height * (aspect || width / height))
    const contentHeight = contentWidth / (aspect || width / height)
    current.current = { scale, x: clamp(x, Math.max(0, (contentWidth * scale - width) / 2)),
      y: clamp(y, Math.max(0, (contentHeight * scale - height) / 2)) }
    setTransform(current.current)
  }

  function down(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return
    const point = { x: event.clientX, y: event.clientY }
    if (!pointers.current.size) {
      start.current = point
      moved.current = false
      multi.current = false
    } else multi.current = true
    pointers.current.set(event.pointerId, point)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const previous = pointers.current.get(event.pointerId)
    if (!previous) return
    const point = { x: event.clientX, y: event.clientY }
    const other = [...pointers.current.entries()].find(([id]) => id !== event.pointerId)?.[1]
    pointers.current.set(event.pointerId, point)
    const { scale, x, y } = current.current
    if (other) {
      const change = distance(point, other) / Math.max(1, distance(previous, other))
      update(Math.max(1, Math.min(4, scale * change)), x, y, event.currentTarget)
      moved.current = true
    } else if (scale > 1) {
      const dx = point.x - previous.x, dy = point.y - previous.y
      update(scale, x + dx, y + dy, event.currentTarget)
      if (start.current && distance(point, start.current) > 8) moved.current = true
    }
  }

  function up(event: PointerEvent<HTMLButtonElement>) {
    pointers.current.delete(event.pointerId)
    if (pointers.current.size || multi.current || !start.current || event.type === 'pointercancel') return
    const dx = event.clientX - start.current.x, dy = event.clientY - start.current.y
    if (current.current.scale === 1 && Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      moved.current = true
      navigate(dx < 0 ? 1 : -1)
    } else if (Math.hypot(dx, dy) > 12) moved.current = true
  }

  return {
    transform, down, move, up,
    click: (keyboard: boolean) => { if (keyboard || (!moved.current && !multi.current)) tap() },
    reset: () => { current.current = initial; setTransform(initial) },
  }
}
