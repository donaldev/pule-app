export type IconName =
  | 'chevronDown'
  | 'chevronUp'
  | 'upload'
  | 'download'
  | 'clock'
  | 'refresh'
  | 'video'
  | 'arrow'
  | 'back'
  | 'play'
  | 'pause'
  | 'fullscreen'
  | 'exitFullscreen'
  | 'previous'
  | 'next'
  | 'plus'
  | 'undo'
  | 'chart'
  | 'user'
  | 'matches'
  | 'home'
  | 'check'
  | 'close'
  | 'sun'
  | 'moon'
  | 'wifi'
  | 'trophy'
  | 'share'
  | 'heart'
  | 'more'
  | 'target'
  | 'poolTable'
const paths: Record<IconName, string> = {
  chevronDown: 'm6 9 6 6 6-6',
  chevronUp: 'm6 15 6-6 6 6',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6',
  download: 'M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4',
  clock: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  refresh: 'M20 4v6h-6m6 0a8 8 0 1 0 0 5',
  video: 'M3 6h12v12H3z M15 10l6-4v12l-6-4',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  back: 'M19 12H5m6-6-6 6 6 6',
  play: 'm9 5 11 7-11 7V5Z',
  pause: 'M8 5v14M16 5v14',
  fullscreen: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  exitFullscreen: 'M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5',
  previous: 'M6 5v14m13-14L9 12l10 7V5Z',
  next: 'M18 5v14M5 5l10 7-10 7V5Z',
  plus: 'M12 5v14M5 12h14',
  undo: 'M8 4 3 9l5 5M3 9h10a7 7 0 0 1 0 14',
  chart: 'M4 19V5m0 14h17M8 14l4-5 4 2 5-7',
  user: 'M20 21v-2a6 6 0 0 0-6-6h-4a6 6 0 0 0-6 6v2M16 5a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  matches: 'M5 3h14v18H5V3Zm4 5h6m-6 4h6m-6 4h4',
  home: 'm3 10 9-7 9 7v11h-7v-7h-4v7H3V10Z',
  check: 'm5 12 4 4L19 6',
  close: 'm6 6 12 12M6 18 18 6',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  moon: 'M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z',
  wifi: 'M3 8a15 15 0 0 1 18 0M6 12a10 10 0 0 1 12 0m-9 4a5 5 0 0 1 6 0m-3 4h.01M3 3l18 18',
  trophy:
    'M8 3h8v7a4 4 0 0 1-8 0V3Zm0 2H4v3a4 4 0 0 0 4 4m8-7h4v3a4 4 0 0 1-4 4m-4 2v5m-4 2h8',
  heart: 'M20.8 8.6c0 4.3-8.8 9.4-8.8 9.4S3.2 12.9 3.2 8.6a4.5 4.5 0 0 1 8.8-1.1 4.5 4.5 0 0 1 8.8 1.1Z',
  poolTable: 'M3 6h18v12H3zM6 9h12v6H6zM3 6l3 3m15-3-3 3M3 18l3-3m15 3-3-3M12 6v3m0 6v3',
  target: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 12h.01',
  more: 'M5 12h.1M12 12h.1M19 12h.1',
  share: 'M12 16V3m-5 5 5-5 5 5M5 13v8h14v-8',
}
export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  )
}
