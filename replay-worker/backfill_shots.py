"""Index an existing render without rendering, publishing or cleaning up media."""
import argparse
from bisect import bisect_left
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
from urllib.parse import quote
from uuid import UUID

import cv2
import numpy as np

from replay_processor import LEAD_IN, detect_clips
from replay_worker import MAX_BYTES, SupabaseAPI, prepare_analysis_source, validate_corners, verify_video
from shot_index import classify, expected_radius, geometry, packet_timing


# Historical manifests use the existing presentation bounds within the published segments.
HISTORICAL_TAIL = 0.5


def index_replay(path, job, manifest, work):
    with path.open('rb') as video:
        digest = hashlib.file_digest(video, 'sha256').hexdigest()
    if digest != manifest['sha256']:
        raise ValueError('Replay differs from the audited edit manifest')
    raw_corners = job.get('corners')
    if raw_corners is None:
        raise ValueError('The published replay has no verified calibration')
    verified = verify_video(path)
    pts, end = packet_timing(path, bound_to_container=True)
    codec = subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                                     '-show_entries', 'stream=width,height', '-of', 'json', str(path)])
    shape = json.loads(codec)['streams'][0]
    width, height = shape['width'], shape['height']
    original_w, original_h = job['source_width'], job['source_height']
    if height != 960 or abs(width - original_w * height / original_h) > 2:
        raise ValueError('Published dimensions do not match the calibrated worker render')
    analysis, _ = prepare_analysis_source(path, work)
    analysis_pts, _ = packet_timing(analysis)
    shift = pts[0] - analysis_pts[0]
    if len(analysis_pts) != len(pts) or any(abs(a + shift - b) > .002 for a, b in zip(analysis_pts, pts)):
        raise ValueError('Published presentation timestamps could not be verified')
    corners = np.asarray(raw_corners, dtype=np.float32) * [width / original_w, height / original_h]
    corners = validate_corners(analysis, {'table_corners': corners, 'source_width': width, 'source_height': height})
    corners_file = work / 'corners.npy'
    np.save(corners_file, corners)

    starts = manifest['starts_ms']
    if not starts or len(starts) > 1000 or starts != sorted(set(starts)):
        raise ValueError('Invalid audited segment starts')
    indices = []
    for ms in starts:
        at = bisect_left(pts, (ms - .5) / 1000)
        if at == len(pts) or round(pts[at] * 1000) != ms:
            raise ValueError('An audited cut is not aligned to a published video frame')
        indices.append(at)
    if indices[0] != 0 or len(set(indices)) != len(indices):
        raise ValueError('Audited cuts must cover the complete render')
    # The original worker encodes each run separately. Independently verify
    # each claimed splice begins at a video keyframe.
    probe = subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                                    '-skip_frame', 'nokey', '-show_frames', '-show_entries',
                                    'frame=best_effort_timestamp_time', '-of', 'json', str(path)])
    keys = {round(float(f['best_effort_timestamp_time']) * 1000) for f in json.loads(probe)['frames']}
    if not set(starts) <= keys:
        raise ValueError('An audited splice did not begin with a keyframe')

    crop, plane, polygon = geometry(corners, 1)
    radius, inside = expected_radius(crop, plane, polygon)
    rows = []
    for first, stop in zip(indices, indices[1:] + [len(pts)]):
        if stop - first < 3:
            raise ValueError('Audited segment is too short to verify')
        motion = {}
        detect_clips(analysis, corners_file, motion, frame_range=(first, stop))
        if motion['frame_count'] != stop - first:
            raise ValueError('Decoded frame count differs from the published timeline')
        lo, hi = pts[first], pts[stop] if stop < len(pts) else min(end, verified['duration_seconds'])
        for a, b in motion['shots']:
            start_index = min(stop - 1, first + round(a * motion['fps']))
            stop_index = min(stop, first + round(b * motion['fps']))
            start = pts[start_index]
            finish = pts[stop_index] if stop_index < stop else hi
            if start >= finish:
                continue
            try:
                high = classify(analysis, crop, polygon, radius, inside, start - shift, finish - shift,
                                segment=(max(0, lo - shift), hi - shift))
            except (ValueError, RuntimeError, cv2.error, subprocess.CalledProcessError):
                high = False
            rows.append(dict(candidate_key=f'{start_index}:{stop_index}', shot_number=len(rows) + 1,
                             motion_start_ms=round(start * 1000), motion_end_ms=round(finish * 1000),
                             replay_start_ms=round(max(lo, start - LEAD_IN) * 1000),
                             replay_end_ms=round(min(hi, finish + HISTORICAL_TAIL) * 1000),
                             segment_replay_start_ms=round(lo * 1000), segment_replay_end_ms=round(hi * 1000),
                             confidence='high' if high else 'possible'))
    return rows


def fetch_replay(api, key, target):
    if not re.fullmatch(r'[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.mp4', key):
        raise ValueError('Replay is not a calibrated worker render')
    conn, response = api._request('GET', '/storage/v1/object/authenticated/frame-replays/' + quote(key, safe='/'))
    try:
        end = time.monotonic() + 300
        size = 0
        with target.open('wb') as file:
            while chunk := response.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_BYTES or time.monotonic() > end:
                    raise ValueError('Published replay exceeds read limits')
                file.write(chunk)
    finally:
        conn.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest', type=Path, required=True)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    audited = json.loads(args.manifest.read_text())
    if not isinstance(audited, list) or len(audited) > 5:
        raise ValueError('Provide at most five audited replay manifests')
    manifests = {str(UUID(record['frame_id'])): record for record in audited}
    if len(manifests) != len(audited):
        raise ValueError('Duplicate frame ID in audit manifest')
    cv2.setNumThreads(1)
    api = SupabaseAPI(os.environ['SUPABASE_URL'], os.environ['SUPABASE_SERVICE_ROLE_KEY'])
    targets = api.rpc('get_replay_shot_backfill_targets', {'p_frames': list(manifests) or None})
    for item in targets:
        frame = item['frame_id']
        manifest = manifests.pop(frame, None)
        if manifest is None or not item['corners']:
            print(json.dumps({'frame': frame, 'status': 'audited_cuts_required' if item['corners'] else 'missing_calibration'}))
            continue
        try:
            with tempfile.TemporaryDirectory(prefix='pule-shot-backfill-') as directory:
                work = Path(directory)
                path = work / 'replay.mp4'
                fetch_replay(api, item['storage_path'], path)
                shots = index_replay(path, item, manifest, work)
                status = 'validated' if shots else 'no_candidates'
                if args.apply and shots:
                    installed = api.rpc('install_replay_shot_backfill', {'p_frame': frame, 'p_path': item['storage_path'],
                                                                             'p_hash': manifest['sha256'], 'p_shots': shots})
                    status = 'indexed' if installed else 'already_indexed_or_replaced'
                print(json.dumps({'frame': frame, 'status': status, 'candidates': len(shots)}))
        except Exception as error:
            # Do not leak signed URLs, storage paths or transport diagnostics.
            print(json.dumps({'frame': frame, 'status': 'validation_failed',
                              'reason': str(error) if type(error) is ValueError else type(error).__name__}))
    for frame in manifests:
        print(json.dumps({'frame': frame, 'status': 'already_indexed_or_missing'}))


if __name__ == '__main__':
    main()
