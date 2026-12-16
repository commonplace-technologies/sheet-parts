/**
 * One of the pipeline worker's chart-fit workers (`core/chartPool.ts`): it
 * works the batches of chart fits the run hands it, and posts back the
 * answers with the kernel calls it made.
 */
import { serveChartFits, type ChartReply, type ChartRequest } from './core/chartPool';

const serve = serveChartFits((r: ChartReply) => (self as unknown as Worker).postMessage(r), performance.timeOrigin);
self.onmessage = (e: MessageEvent<ChartRequest>) => serve(e.data);
