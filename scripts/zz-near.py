# Trial, never to merge: breaks one rule of #212 at a time and plays its new page tests.
import os,re,subprocess
assert os.uname().sysname=="Linux" and os.environ.get("HOME")=="/home/runner","Only on a computer that GitHub throws away"
d="web"; G="right beside|opens no menu|gap between|refusal moves|before Stop came under it"
M="src/ui/moved.ts"
B={"(nothing)":(M,"const SETTLES = 500;","const SETTLES = 500; "),
"what takes a tap":(M,'target instanceof Element && target.closest(TAKES) ? undefined : ',''),
"what lay there":(M,'  if (document.elementFromPoint(x!, y!) !== on) return "changed";\n',''),
"beside does not count":(M,"const REACH = 16","const REACH = -1"),
"another one as near":(M,'[...now].some(isElse) ? "unclear" : undefined','undefined'),
"what lay over it":(M,"then.top !== today.top || ",""),
"what went":(M,"!then || !today || then.top !== today.top || hasMoved(then.stand!, today.stand!)","then && today && (then.top !== today.top || hasMoved(then.stand!, today.stand!))"),
"the button tells what it does":("src/ui/parts.tsx","        stands(one, means);\n",""),
"every answer tells it":("src/ui/parts.tsx","        stands(one, means);","        if (i === 0) stands(one, means);"),
"what a refusal moved":("src/ui/parts.tsx","return refuses(() => flushSync(() => miss(why)));","return miss(why);"),
"which sentence":("src/ui/parts.tsx",'missed === "changed" ?','missed ?'),
"which sentence in a list":("src/components/command.tsx",'taps > 0 ? missOf(currentTarget) : undefined','taps > 0 && missOf(currentTarget) ? "changed" : undefined'),
"a row of a menu":("src/components/dropdown-menu.tsx","row ? !missOf(row)","row ? beganOn(row)"),
"More":("src/screens/ThingMenu.tsx","from && !missOf(from) &&","from &&")}
def run(*a,**k): return subprocess.run(a,capture_output=True,text=True,cwd=d,**k)
def play(*more): return run("node","node_modules/@playwright/test/cli.js","test","decisions","chips","menus","home","own-words","-g",G,"--workers=4","--reporter=line",*more,timeout=420).stdout
def build():
    r=run("node","node_modules/vite/bin/vite.js","build",timeout=300); assert r.returncode==0,r.stderr[-400:]
def said(o): return re.findall(r"\d+ (?:passed|failed|flaky|skipped)",o),sorted(set(x.strip()[:130] for x in re.findall(r"^ +> +\d+ .*",o,re.M)))
build(); print("NEAR ten times",*said(play("--repeat-each=10")),flush=True)
for n,(p,a,b) in B.items():
    g=open(d+"/"+p).read()
    if g.count(a)!=1: print("NEAR NOT PLAYED",n,g.count(a),flush=True); continue
    open(d+"/"+p,"w").write(g.replace(a,b))
    try: build(); print("NEAR broken:",n,*said(play()),flush=True)
    except Exception as e: print("NEAR NOT PLAYED",n,str(e)[:300],flush=True)
    finally: open(d+"/"+p,"w").write(g)
