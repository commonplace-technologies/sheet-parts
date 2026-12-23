#!/bin/bash
# usage: run.sh label [models...]; EXP env passed through
cd /home/claude/sheet-parts; export CORPUS_DIR=/home/claude/sheet-parts/corpus/models
npx esbuild corpus/exp.ts --bundle --platform=node --format=esm --outfile=/home/claude/exp/exp.bundle.mjs --log-level=error || exit 1
label=$1; shift
models=${@:-cube open-tube cone torus mobius spot cow stanford-bunny suzanne teapot beetle fandisk rocker-arm max-planck igea nefertiti ogre armadillo happy xyzrgb_dragon}
out=/home/claude/exp/$label.jsonl; : > $out
printf "%s\n" $models | xargs -P ${JOBS:-4} -I{} sh -c 'node --max-old-space-size=3500 /home/claude/exp/exp.bundle.mjs {} >> '$out' 2>/home/claude/exp/'$label'-{}.err || echo "{\"model\":\"{}\",\"fail\":1}" >> '$out
python3 - $out <<'PY'
import json,sys
rows=[json.loads(l) for l in open(sys.argv[1]) if l.strip()]
print(len(rows),'models; parts',sum(r.get('parts',0) for r in rows),'pieces',sum(r.get('pieces',0) for r in rows),'time',round(sum(r.get('s',0) for r in rows)),'s; fails',[r['model'] for r in rows if r.get('fail')])
PY
