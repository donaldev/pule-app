import sys
from pathlib import Path as _Path
sys.path.insert(0, str(_Path(__file__).resolve().parents[1]))
import unittest
import numpy as np
from replay_processor import padded_bounds, select_clips


class ClipSelectionTests(unittest.TestCase):
    def test_no_motion_produces_no_clips(self):
        times = np.arange(0, 10, 1/15)
        self.assertEqual(select_clips(times, np.zeros_like(times), 10), [])

    def test_motion_produces_clip_with_padding(self):
        times = np.arange(0, 10, 1/15)
        scores = np.where((times >= 4) & (times < 5), 2000, 0)
        raw = []
        clips = select_clips(times, scores, 10, raw)
        self.assertEqual(len(clips), 1)
        self.assertEqual(len(raw), 1)
        self.assertAlmostEqual(clips[0][0], raw[0][0] - 2)
        self.assertAlmostEqual(padded_bounds(*raw[0], 10)[1], raw[0][1] + 3.5)
        self.assertAlmostEqual(clips[0][1], raw[0][1] + 4)

    def test_padding_stays_inside_recording(self):
        self.assertEqual(padded_bounds(0.4, 9.6, 10), (0, 10))

    def test_overlapping_padded_shots_merge(self):
        times = np.arange(0, 15, 1/15)
        scores = np.where(((times >= 4) & (times < 5)) | ((times >= 9) & (times < 10)), 2000, 0)
        raw = []
        self.assertEqual(len(select_clips(times, scores, 15, raw)), 1)
        self.assertEqual(len(raw), 2)


if __name__ == '__main__':
    unittest.main()
