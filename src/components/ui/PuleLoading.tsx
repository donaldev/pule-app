import { useId } from 'react'

export function PuleLoading({ label = 'Loading Pule', launch = false }: { label?: string; launch?: boolean }) {
  const shading = useId()
  return <div className={launch ? 'pule-loading pule-launch' : 'pule-loading'} role="status" aria-label={label}>
    {launch && <span className="wordmark" aria-hidden="true">pule<span>●</span></span>}
    <svg className="pule-cue" viewBox="0 0 252 52" aria-hidden="true" focusable="false">
      <ellipse cx="221" cy="42" rx="12" ry="2" fill="#000" opacity=".28" />
      <g className="pule-cue-stroke">
        <path d="M35 22h43v8H35a4 4 0 0 1 0-8Z" fill="#5d3927" />
        <path d="M43 23h34v6H43Z" fill="#472d23" />
        <path d="M78 22 195 24v4L78 30Z" fill="#bb8f59" />
        <path d="m78 23 117 2v1L78 26Z" fill="#dfbc86" />
        <path d="M195 24h7v4h-7Z" fill="#eee4cf" />
        <path d="M202 24h3v4h-3Z" fill="#71918a" />
      </g>
      <defs>
        <radialGradient id={shading} cx="35%" cy="30%" r="68%">
          <stop offset="0%" stopColor="#fff9ec" />
          <stop offset="62%" stopColor="#e9dfcc" />
          <stop offset="100%" stopColor="#b9ab96" />
        </radialGradient>
      </defs>
      <circle cx="221" cy="26" r="13" fill={`url(#${shading})`} />
    </svg>
  </div>
}
