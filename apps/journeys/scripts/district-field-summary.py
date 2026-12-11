"""Export anonymous counts for one district from a private district-day field workbook."""
import argparse
import json
import re
from datetime import date, datetime, timedelta
from pathlib import Path
from zipfile import BadZipFile

from openpyxl import load_workbook

MARKETS = {'west-kowloon': ('WK', 'West Kowloon'), 'xinyi': ('XY', 'Xinyi')}
OUTCOMES = {
    ('Observed', 'Unaided'): 'observedUnaided', ('Observed', 'Assisted'): 'observedAssisted',
    ('Observed', 'Did not reach'): 'observedDidNotReach', ('Self-reported', 'Unaided'): 'reportedUnaided',
    ('Self-reported', 'Assisted'): 'reportedAssisted', ('Self-reported', 'Did not reach'): 'reportedDidNotReach',
}
UUID = re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', re.I)


def summary(book, market):
    run, outings = book['Run'], book['Outings']
    sha, run_id, start = (run[cell].value for cell in ('B5', 'B7', 'B8'))
    if not re.fullmatch('[a-f0-9]{40}', str(sha)) or not UUID.fullmatch(str(run_id)):
        raise ValueError('Enter the full release commit and run UUID on the Run sheet.')
    if isinstance(start, datetime) and start.time() == datetime.min.time():
        start = start.date()
    if type(start) is not date:
        raise ValueError('Enter an Excel date for the first UTC day on the Run sheet.')
    last = start + timedelta(days=13)
    slots = {f'{prefix}-{i:02}': (key, label) for key, (prefix, label) in MARKETS.items() for i in range(1, 7)}
    seen, editions = set(), {}
    result = dict(schemaVersion=1, runId=run_id.lower(), releaseSha=sha, market=market,
                  **{'from': start.isoformat(), 'to': last.isoformat()}, missed=0, withdrawn=0, unresolved=0)
    for row in outings.iter_rows(min_row=5, max_col=9):
        slot, district, consent, outing, when, edition, source, arrival, evidence = (c.value for c in row)
        if not any(c.value is not None for c in row):
            continue
        if slot not in slots or slot in seen or district != slots[slot][1]:
            raise ValueError('Check the twelve unique outing slots and their assigned districts.')
        seen.add(slot)
        if slots[slot][0] != market:
            continue
        if consent == 'Withdrawn':
            result['withdrawn'] += 1
        elif outing == 'Missed':
            result['missed'] += 1
        elif (consent == 'Consented' and outing == 'Attempted' and isinstance(when, (date, datetime)) and
              start <= (when.date() if isinstance(when, datetime) else when) <= last and
              UUID.fullmatch(str(edition)) and (source, arrival) in OUTCOMES and
              row[8].data_type != 'f' and str(evidence or '').strip()):
            counts = editions.setdefault(edition.lower(), dict.fromkeys(OUTCOMES.values(), 0))
            counts[OUTCOMES[source, arrival]] += 1
        else:
            result['unresolved'] += 1
    if seen != slots.keys():
        raise ValueError('Restore all twelve planned outing slots before exporting.')
    result['editions'] = [dict(editionId=key, **editions[key]) for key in sorted(editions)]
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('workbook', type=Path)
    parser.add_argument('market', choices=MARKETS)
    parser.add_argument('output', type=Path, help='new private JSON file')
    args = parser.parse_args()
    try:
        book = load_workbook(args.workbook, read_only=True, data_only=False, keep_links=False)
        try:
            data = summary(book, args.market)
        finally:
            book.close()
        with args.output.open('x', encoding='utf-8') as output:
            output.write(json.dumps(data, indent=2) + '\n')
    except FileExistsError:
        parser.exit(1, 'Choose a new output filename.\n')
    except (KeyError, ValueError, OSError, BadZipFile) as error:
        parser.exit(1, (str(error) if type(error) is ValueError else 'Check the workbook, sheets and output path.') + '\n')
