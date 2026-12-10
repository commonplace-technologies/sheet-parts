// Downloads the corpus's scanned and classic models into corpus/models/ (not committed).
// Most come from Alec Jacobson's common-3d-test-models; see corpus/README.md for each one's source.
import { mkdir, writeFile, access } from 'node:fs/promises';
import path from 'node:path';

const BASE = 'https://raw.githubusercontent.com/alecjacobson/common-3d-test-models/master/data/';
export const MODELS = [
    'spot', 'cow', 'stanford-bunny', 'suzanne', 'teapot', 'beetle', 'fandisk', 'rocker-arm',
    'max-planck', 'igea', 'nefertiti', 'ogre', 'armadillo', 'happy', 'xyzrgb_dragon',
];
const dir = path.join(path.dirname(new URL(import.meta.url).pathname), 'models');
await mkdir(dir, { recursive: true });
for (const name of MODELS) {
    const file = path.join(dir, `${name}.obj`);
    try { await access(file); console.log(`have ${name}`); continue; } catch { /* fetch it */ }
    const res = await fetch(`${BASE}${name}.obj`);
    if (!res.ok) { console.error(`${name}: HTTP ${res.status}`); process.exitCode = 1; continue; }
    await writeFile(file, Buffer.from(await res.arrayBuffer()));
    console.log(`got ${name}`);
}
