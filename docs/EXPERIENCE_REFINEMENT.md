# Experience refinement

## Priority blocker — downloaded shots on Android

Individual shot downloads played in Google Photos but showed no gallery
duration. Android’s video picker reported 0.00 and sharing failed. Full replay
downloads showed a duration. The shot exporter used fragmented MP4, with zero
durations and empty sample tables in the initial movie metadata.

Acceptance criteria

- Export `.mp4` files with MIME type `video/mp4`, a finalized non-fragmented
  movie, populated sample tables and positive movie and track durations.
- H.264 video and AAC audio where present decode successfully. Preserve the
  saved trim, audio synchronisation, display orientation and framing.
- Verify both keyframe-aligned and between-keyframe trims, very short clips,
  and silent source footage. Copy compatible packets when the trim permits.
- On physical Android, confirm that the gallery and share picker display the
  duration and that Google Photos and a messaging app can send the clip to
  another person who can play it.
