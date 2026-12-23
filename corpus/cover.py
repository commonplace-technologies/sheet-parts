import json, sys, numpy as np
from scipy.optimize import milp, LinearConstraint, Bounds
from scipy.sparse import csr_matrix
d = json.load(open(sys.argv[1])); cand = d['cand']; nT = d['nT']
# atoms: triangles grouped by the set of candidates covering them
cov = [[] for _ in range(nT)]
for i, ts in enumerate(cand):
    for t in ts: cov[t].append(i)
atoms = {}
for t in range(nT): atoms.setdefault(tuple(cov[t]), 0)
rows = [k for k in atoms if k]
r, c = [], []
for j, k in enumerate(rows):
    for i in k: r.append(j); c.append(i)
A = csr_matrix((np.ones(len(r)), (r, c)), shape=(len(rows), len(cand)))
res = milp(c=np.ones(len(cand)), constraints=LinearConstraint(A, lb=1, ub=np.inf), integrality=np.ones(len(cand)), bounds=Bounds(0, 1), options={'time_limit': 120})
x = res.x if res.x is not None else None
sel = [i for i in range(len(cand)) if x is not None and x[i] > 0.5] or d['best']
sys.stderr.write(f"atoms {len(rows)} cand {len(cand)} greedy {len(d['best'])} milp {len(sel)} status {res.status} bound {getattr(res,'mip_dual_bound',None)}\n")
print(json.dumps(sel))
