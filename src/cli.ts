// Usage: tsx src/cli.ts <folder with .dxl files> <output folder> [--as-of=YYYY-MM-DD]
// Optional <folder>/usage.json: { "hr-leave.nsf": { "activeUsers90d": 120, "criticality": "high" } }
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDxl } from './dxl.js';
import { assessPortfolio } from './assess.js';
import { toHtml, toJson, toMarkdown } from './report.js';
import type { Usage } from './model.js';

const args = process.argv.slice(2);
const positional = args.filter((a) => !a.startsWith('--'));
const asOfArg = args.find((a) => a.startsWith('--as-of='))?.split('=')[1];
const [input = 'samples', output = 'reports'] = positional;
const asOf = asOfArg ? new Date(`${asOfArg}T00:00:00Z`) : new Date();
if (Number.isNaN(asOf.getTime())) throw new Error(`bad --as-of date: ${asOfArg}`);

const files = readdirSync(input).filter((f) => f.toLowerCase().endsWith('.dxl')).sort();
if (!files.length) {
  console.error(`No .dxl files in ${input}`);
  process.exit(1);
}

const designs = files.map((f) => parseDxl(readFileSync(join(input, f), 'utf8'), f));
const usagePath = join(input, 'usage.json');
const usage: Record<string, Usage> = existsSync(usagePath) ? JSON.parse(readFileSync(usagePath, 'utf8')) : {};

const portfolio = assessPortfolio(designs, usage, asOf);
mkdirSync(output, { recursive: true });
writeFileSync(join(output, 'assessment.md'), toMarkdown(portfolio));
writeFileSync(join(output, 'assessment.html'), toHtml(portfolio));
writeFileSync(join(output, 'assessment.json'), toJson(portfolio));

const t = portfolio.totals;
console.log(`Assessed ${t.apps} applications (${t.documents} documents): ${t.retire} retire, ${t.migrate} migrate, ${t.rebuild} rebuild, ${t.personDays} person-days.`);
for (const a of portfolio.apps) {
  console.log(`  ${a.decision.padEnd(8)} wave ${String(a.wave ?? '-').padEnd(2)} ${a.effort.personDays.toString().padStart(6)} d  ${a.app.title}  (${a.findings.length} findings)`);
}
console.log(`Reports: ${join(output, 'assessment.html')}, assessment.md, assessment.json`);
