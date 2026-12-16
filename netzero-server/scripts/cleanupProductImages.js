const { cleanup } = require('../src/services/ProductImageRetirementService');
const { closePool } = require('../src/config/database');

async function main(args) {
  if (args.some((arg) => arg !== '--apply' && !/^--limit=\d+$/.test(arg))) {
    throw new Error('Usage: node scripts/cleanupProductImages.js [--apply] [--limit=100]');
  }
  const limit = Number(args.find((arg) => arg.startsWith('--limit='))?.slice(8) ?? 100);
  const dryRun = !args.includes('--apply');
  const result = await cleanup({ limit, dryRun });
  console.log(JSON.stringify({ dryRun, ...result }));
}

main(process.argv.slice(2))
  .catch((error) => {
    console.error('Image retirement failed:', error.code || error.name);
    process.exitCode = 1;
  })
  .finally(closePool);
