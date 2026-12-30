import { createApp } from './app.js';
import { connectDb } from './config/db.js';
import { env } from './config/env.js';
import { Batch } from './models/Batch.js';
import { runSeed } from './scripts/seed.js';

async function main() {
  await connectDb();
  // Sync Batch indexes so the legacy global unique `batchNo_1` index is
  // dropped and the per-product unique `{ productId, batchNo }` index exists.
  try {
    await Batch.syncIndexes();
  } catch (err) {
    console.error('Batch index sync failed (API still running):', err);
  }
  const app = createApp();
  const host = process.env.HOST ?? '0.0.0.0';
  app.listen(env.port, host, () => {
    console.log(`SureTech eBMR API listening on http://${host}:${env.port}`);
  });
  // Seed after listen so Railway health checks do not 502 during seed.
  try {
    await runSeed();
  } catch (err) {
    console.error('Seed failed (API still running):', err);
  }
}

main().catch((err) => {
  console.error('Failed to start server', err);
  process.exit(1);
});
