#!/usr/bin/env python3
"""Summarize measured core timings and sampled process resources without dependencies."""
import csv
import json
import pathlib
import statistics
import sys

root = pathlib.Path(sys.argv[1])
rows = []
for run in ['before', 'lookup-only', 'after', 'soak', 'playback']:
    for record in json.loads((root / run / 'timings.json').read_text()):
        if record['event'] != 'result':
            continue
        values = record['ms']
        rows.append([run, record['name'], len(values), statistics.median(values), min(values), max(values)])
with (root / 'summary.csv').open('w', newline='') as stream:
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(['run', 'operation', 'samples', 'p50_ms', 'min_ms', 'max_ms'])
    writer.writerows(rows)
resource_rows = []
for run in ['before', 'lookup-only', 'after', 'soak', 'playback']:
    samples = json.loads((root / run / 'resources.json').read_text())
    for stage in dict.fromkeys(s['stage'] for s in samples):
        group = [s for s in samples if s['stage'] == stage]
        # Trim transitions for steady CPU; retain every sample for peak RSS.
        middle = [s for s in group if group[0]['t'] + .75 <= s['t'] <= group[-1]['t'] - .75] or group
        resource_rows.append([run, stage, len(group), max(s['rssKiB'] for s in group) / 1024,
                              group[-1]['rssKiB'] / 1024, statistics.median(s['cpuPercent'] for s in middle)])
with (root / 'resource-summary.csv').open('w', newline='') as stream:
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(['run', 'stage', 'samples', 'sampled_peak_rss_MiB', 'last_rss_MiB', 'steady_cpu_median_percent'])
    writer.writerows(resource_rows)
print('summary.csv and resource-summary.csv written')
