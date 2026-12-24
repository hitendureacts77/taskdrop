"""Turns OpenStreetMap downloads (Overpass JSON) into the small files in data/. Map data (c) OpenStreetMap contributors, ODbL.
Use: python prep-data.py <folder with roads, minor, land and bld .json> <output folder>"""
import json,math,sys,os
src,out=sys.argv[1],sys.argv[2]; os.makedirs(out,exist_ok=True)
L=lambda f:json.load(open(os.path.join(src,f),encoding='utf8'))['elements']
q=lambda g:(round((g['lon']-78)*1e5),round((g['lat']-17)*1e5))
def dp(p,eps):
    if len(p)<3: return p
    a,b=p[0],p[-1]; dx,dy=b[0]-a[0],b[1]-a[1]; n=math.hypot(dx,dy); m=0;k=0
    for i in range(1,len(p)-1):
        d=abs(dy*(p[i][0]-a[0])-dx*(p[i][1]-a[1]))/n if n else math.hypot(p[i][0]-a[0],p[i][1]-a[1])
        if d>m:m,k=d,i
    return dp(p[:k+1],eps)[:-1]+dp(p[k:],eps) if m>eps else [a,b]
def enc(p):
    o=[];x=y=0
    for a,b in p:o+=[a-x,b-y];x,y=a,b
    return o
def dump(name,rows):
    f=os.path.join(out,name)
    open(f,'w',encoding='utf8',newline='\n').write('[\n'+',\n'.join(json.dumps(r,separators=(',',':'),ensure_ascii=False) for r in rows)+'\n]\n')
    print(name,len(rows),os.path.getsize(f))
# main roads, cut at junctions so travel time can be worked out
C={'motorway':0,'trunk':1,'primary':2,'secondary':3,'tertiary':4}
ways=L('roads.json'); use={}
for w in ways:
    for i,n in enumerate(w['nodes']): use[n]=use.get(n,0)+(2 if i in(0,len(w['nodes'])-1) else 1)
ids={};rows=[]
for w in ways:
    t=w['tags'];c=C[t['highway'].replace('_link','')];one={'yes':1,'-1':-1}.get(t.get('oneway'),1 if t['highway'].startswith('motorway') or t.get('junction')=='roundabout' else 0)
    cur=[];s=None;length=0;prev=None
    for n,g in zip(w['nodes'],w['geometry']):
        p=q(g)
        if prev: length+=math.hypot((p[0]-prev[0])*1.0615,(p[1]-prev[1])*1.1065)
        cur.append(p);prev=p
        if s is None:s=n
        elif use[n]>1 or length>450:
            a,b=ids.setdefault(s,len(ids)),ids.setdefault(n,len(ids))
            if a!=b: rows.append([a,b,c,one,round(length)]+enc(dp(cur,4)))
            cur=[p];s=n;length=0
dump('roads.json',rows)
minor=[enc(dp([q(g) for g in w['geometry']],3)) for w in L('minor.json')]; dump('streets.json',minor)
def area(p): return abs(sum(p[i][0]*p[(i+1)%len(p)][1]-p[(i+1)%len(p)][0]*p[i][1] for i in range(len(p))))/2
land=[]
for e in L('land.json'):
    t=e['tags']
    if t.get('railway')=='subway': land.append(['m']+enc(dp([q(g) for g in e['geometry']],4)));continue
    k='w' if t.get('natural')=='water' else 'p' if t.get('leisure')=='park' else None
    if not k: continue
    if e['type']=='way': rings=[[q(g) for g in e['geometry']]]
    else:
        seg=[[q(g) for g in m['geometry']] for m in e['members'] if m.get('role')=='outer' and m.get('geometry')];rings=[]
        while seg:
            r=seg.pop()
            while r[0]!=r[-1]:
                for i,s in enumerate(seg):
                    if s[0]==r[-1]: r+=s[1:];seg.pop(i);break
                    if s[-1]==r[-1]: r+=s[::-1][1:];seg.pop(i);break
                else: break
            if r[0]==r[-1]: rings.append(r)
    for r in rings:
        if r[0]!=r[-1] or area(r)<(3000 if k=='w' else 6000): continue
        z=dp(r[:len(r)//2+1],5)[:-1]+dp(r[len(r)//2:],5)
        if len(z)>3: land.append([k]+enc(z))
dump('land.json',land)
b=[]
for i,w in enumerate(L('bld.json')):
    p=[q(g) for g in w['geometry']]
    if p[0]!=p[-1]: continue
    a=area(p)*1.17; lv=w['tags'].get('building:levels','')
    f=int(float(lv)) if lv.replace('.','').isdigit() else (2 if a<150 else 4 if a<700 else 6 if a<2500 else 9)
    b.append([max(1,min(f,45))]+enc(dp(p[:len(p)//2+1],1)[:-1]+dp(p[len(p)//2:],1)))
dump('buildings.json',b)
