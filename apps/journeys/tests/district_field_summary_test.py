from datetime import datetime
from pathlib import Path
import json
import runpy
import unittest
from uuid import uuid4
from openpyxl import Workbook

summary = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts/district-field-summary.py'))['summary']


class FieldWorkbookTest(unittest.TestCase):
    def setUp(self):
        self.book = Workbook()
        run = self.book.active
        run.title = 'Run'
        run['B5'], run['B7'], run['B8'] = 'a' * 40, str(uuid4()), datetime(2026, 11, 1)
        self.s = self.book.create_sheet('Outings')
        self.edition = str(uuid4())
        for i in range(12):
            row = [f'{"WK" if i < 6 else "XY"}-{i % 6 + 1:02}', 'West Kowloon' if i < 6 else 'Xinyi',
                   'Consented', 'Attempted', datetime(2026, 11, 14, 23, 59), self.edition,
                   'Observed', 'Unaided', 'private-observer', 'private-device', 'private-note', 'private-case', '=0']
            for col, value in enumerate(row, 1):
                self.s.cell(i + 5, col, value)

    def test_counts_withdrawals_and_window_edges_without_disclosure(self):
        self.s['C5'], self.s['D6'], self.s['E7'] = 'Withdrawn', 'Missed', datetime(2026, 11, 15)
        self.s['G8'], self.s['F8'] = 'Self-reported', str(uuid4())
        data = summary(self.book, 'west-kowloon')
        self.assertEqual([data[k] for k in ('withdrawn','missed','unresolved')], [1,1,1])
        self.assertEqual(len(data['editions']), 2)
        self.assertEqual(sum(e['observedUnaided'] for e in data['editions']), 2)
        self.assertEqual(sum(e['reportedUnaided'] for e in data['editions']), 1)
        self.assertNotIn('private-', json.dumps(data))
        self.assertEqual(summary(self.book, 'xinyi')['editions'][0]['observedUnaided'], 6)

    def test_missing_or_duplicate_slot_is_rejected(self):
        self.s['A15'] = 'XY-06'
        with self.assertRaises(ValueError): summary(self.book, 'west-kowloon')


if __name__ == '__main__':
    unittest.main()
