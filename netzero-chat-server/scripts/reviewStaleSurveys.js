const { withTransaction, closePool } = require('../src/config/database');
const { flagStaleEvaluations } = require('../src/models/ProductSurvey');

async function main(args) {
  if (args.some((arg) => arg !== '--apply'))
    throw new Error('Usage: node scripts/reviewStaleSurveys.js [--apply]');
  const dryRun = !args.includes('--apply');
  const count = await withTransaction((tx) => flagStaleEvaluations({ limit: 100, dryRun }, { tx }));
  console.log(JSON.stringify({ dryRun, count }));
}

main(process.argv.slice(2))
  .catch((error) => {
    console.error('Survey review sweep failed:', error.code || error.name);
    process.exitCode = 1;
  })
  .finally(closePool);
