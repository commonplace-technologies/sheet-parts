/** A worker thread of `speed.ts`'s pool: works the batches of chart fits it is sent (`src/core/chartPool.ts`). */
import { parentPort } from 'node:worker_threads';
import { serveChartFits } from '../src/core/chartPool';

const serve = serveChartFits((r) => parentPort!.postMessage(r), performance.timeOrigin);
parentPort!.on('message', serve);
