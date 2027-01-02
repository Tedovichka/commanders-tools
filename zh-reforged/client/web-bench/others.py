# others.py <pmon.txt>: the share of the GPU of every program, over the last 40 seconds of the run
import sys,collections
rows=[l.split() for l in open(sys.argv[1]) if l.strip() and l[0]!='#']
times=sorted({r[0] for r in rows})[-22:-2]
c=collections.Counter(); names={}
for r in rows:
    if r[0] in times and r[4]!='-': c[r[2]]+=int(r[4]); names[r[2]]=r[-1]
print('GPU:', ', '.join('%s %s %.0f%%'%(p,names[p],v/len(times)) for p,v in c.most_common(6)))
