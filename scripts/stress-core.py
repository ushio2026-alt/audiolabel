#!/usr/bin/env python3
"""Generate disposable fixtures; sample the benchmark PID (not unrelated processes)."""
import argparse, json, os, platform, subprocess, sys, threading, time, wave, math, struct, pathlib, statistics
p=argparse.ArgumentParser();p.add_argument('--fixtures',required=True);p.add_argument('--output',required=True);p.add_argument('--binary',required=True)
mode=p.add_mutually_exclusive_group();mode.add_argument('--soak',action='store_true');mode.add_argument('--pan',action='store_true');mode.add_argument('--read-only-root');a=p.parse_args()
root=pathlib.Path(a.fixtures);root.mkdir(parents=True,exist_ok=True)
if any(root.iterdir()) and not (root/'.audiolabel-benchmark').exists(): raise SystemExit('Refuse a nonempty non-fixture directory')
(root/'.audiolabel-benchmark').touch()
def wav(path,channels,seconds,rate):
 if path.exists():return
 chunk=b''.join(struct.pack('<h', int(8000*math.sin(2*math.pi*(300+ch*100)*i/rate))) for i in range(rate) for ch in range(channels))
 with wave.open(str(path),'wb') as w:
  w.setparams((channels,2,rate,0,'NONE','not compressed'))
  for _ in range(seconds): w.writeframesraw(chunk)
for name,ch,sec,rate in [('mono600',1,600,16000),('mono600b',1,600,16000),('eight45',8,45,48000),('thirtytwo15',32,15,48000)]:wav(root/(name+'.wav'),ch,sec,rate)
# Valid sparse WAV, exceeds the decoded budget without consuming disk blocks.
path=root/'oversized.wav'
if not path.exists():
 count=40_000_000
 with open(path,'wb') as f:
  f.write(struct.pack('<4sI4s4sIHHIIHH4sI',b'RIFF',36+count*2,b'WAVE',b'fmt ',16,1,1,16000,32000,2,16,b'data',count*2));f.truncate(44+count*2)
fields=['start_sec','end_sec','duration_sec','wake_word','speaker_type','acoustic_environment','mixed_voice','tts_interrupt_wake','dual_wake','low_snr','notes']
# Use template fields, preserving unknown columns is covered separately by the unit suite.
template=json.load(open(pathlib.Path(__file__).resolve().parents[1]/'config/templates/wake-word.json'))
fields=['start_sec','end_sec','duration_sec']+[f['key'] for f in template['fields']]
def labels(n):
 rows=['\t'.join(fields)]
 for i in range(n):
  d={f['key']:f.get('default','') for f in template['fields']};d.update(start_sec=str(i),end_sec=str(i+0.5),duration_sec='0.500000000')
  rows.append('\t'.join(d[k] for k in fields))
 return '\n'.join(rows)+'\n'
for n in [100,1000,10000]:(root/f'labels-{n}.txt').write_text(labels(n))
for n in [500,5000]:
 d=root/f'files-{n}';d.mkdir(exist_ok=True)
 for i in range(n):
  path=d/f'{i:05}.wav'
  if not path.exists():
   with wave.open(str(path),'wb') as w:w.setparams((1,2,16000,0,'NONE','not compressed'));w.writeframes(b'\0'*320)
  if i%5==0 and not path.with_suffix('.txt').exists():path.with_suffix('.txt').write_text(labels(10))
out=pathlib.Path(a.output);out.mkdir(parents=True,exist_ok=True)
process=subprocess.Popen(['/usr/bin/time','-l',a.binary,str(root)]+(['soak'] if a.soak else ['pan'] if a.pan else [a.read_only_root] if a.read_only_root else []),stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,bufsize=1)
records=[];samples=[];stage='startup';stop=False
# /usr/bin/time execs its child; obtain only descendants of the controlled benchmark wrapper.
def sample():
 while not stop:
  child=subprocess.run(['pgrep','-P',str(process.pid)],capture_output=True,text=True).stdout.strip().splitlines()
  pid=child[0] if child else str(process.pid)
  line=subprocess.run(['ps','-p',pid,'-o','rss=,pcpu=,time='],capture_output=True,text=True).stdout.strip()
  if line:
   rss,cpu,cputime=line.split();samples.append({'t':time.monotonic(),'stage':stage,'rssKiB':int(rss),'cpuPercent':float(cpu),'cpuTime':cputime})
  time.sleep(.1)
thread=threading.Thread(target=sample);thread.start()
start=time.monotonic()
for line in process.stdout:
 try:r=json.loads(line)
 except json.JSONDecodeError:continue
 r['elapsed_s']=time.monotonic()-start;records.append(r)
 if r['event']=='begin':stage=r['name']
 elif r['event']=='idle':stage='idle'
 elif r['event']=='result':
  x=sorted(r['ms']);print(r['name'],f'p50={statistics.median(x):.3f}ms max={max(x):.3f}ms',flush=True)
err=process.stderr.read();status=process.wait();stop=True;thread.join()
(out/'timings.json').write_text(json.dumps(records,indent=2));(out/'resources.json').write_text(json.dumps(samples,indent=2));(out/'time.txt').write_text(err)
(out/'environment.json').write_text(json.dumps({'platform':platform.platform(),'machine':platform.machine(),'startedEpoch':time.time()-(time.monotonic()-start),'duration_s':time.monotonic()-start,'exit':status,'sampleInterval_s':.1,'pidScope':'benchmark process only'},indent=2))
print(err);sys.exit(status)
