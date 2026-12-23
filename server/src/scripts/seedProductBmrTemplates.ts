import mongoose from 'mongoose';
import { connectDb } from '../config/db.js';
import { ensureProductBmrTemplates } from '../services/productBmrTemplates.js';

/**
 * Seed the controlled product-wise BMR templates transcribed from the
 * Suretech BMR examples. Idempotent: existing templates, products and
 * product assignments are never overwritten.
 *
 * Optional positional keys restrict the run, e.g.:
 *   npm run seed:bmr-templates -- angio_kit nerve_block_needle
 */
async function main(): Promise<void> {
  await connectDb();
  const keys = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
  const result = await ensureProductBmrTemplates({
    keys: keys.length > 0 ? keys : undefined,
  });
  console.log('Product BMR template seed complete:');
  console.log(JSON.stringify(result, null, 2));
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error('Product BMR template seed failed:', err);
  try {
    await mongoose.disconnect();
  } catch {
    /* ignore disconnect errors */
  }
  process.exit(1);
});
