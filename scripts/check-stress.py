#!/usr/bin/env python3
"""Reference-machine diagnostic threshold, deliberately separate from portable tests."""
import argparse,json,statistics
p=argparse.ArgumentParser();p.add_argument('timings');p.add_argument('--save-p50-ms',type=float,required=True);a=p.parse_args()
r=next(r for r in json.load(open(a.timings)) if r.get('name')=='save_labels_10000' and r['event']=='result')
v=statistics.median(r['ms']);print(f'save 10000 labels p50={v:.3f} ms; diagnostic budget={a.save_p50_ms} ms')
raise SystemExit(0 if v<a.save_p50_ms else 1)
