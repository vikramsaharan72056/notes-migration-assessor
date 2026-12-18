// Portfolio report as Markdown, HTML and JSON.
import type { Assessment, Portfolio } from './model.js';
import { KNOWN_EXTERNAL } from './assess.js';

const day = (d?: Date) => (d ? d.toISOString().slice(0, 10) : 'unknown');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function escapeHtml(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Markdown table cell: no pipes or line breaks. */
const md = (s: unknown) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

/** Portfolio-level names for rules that have separate LotusScript and formula variants. */
const RULE_TITLES: Record<string, string> = {
  CROSS_DB: 'Cross-database lookups (@DbLookup / @DbColumn, GetDatabase)',
  UI_BOUND: 'UI-bound code (Notes client classes, dialogs, @Prompt, @Command)',
};

function ruleCounts(p: Portfolio) {
  const m = new Map<string, { title: string; severity: string; apps: Set<string>; hits: number }>();
  for (const a of p.apps) for (const f of a.findings) {
    const r = m.get(f.rule) || { title: RULE_TITLES[f.rule] || f.title, severity: f.severity, apps: new Set<string>(), hits: 0 };
    r.apps.add(a.app.title);
    r.hits += f.occurrences;
    m.set(f.rule, r);
  }
  const order = { critical: 0, high: 1, medium: 2, low: 3 } as Record<string, number>;
  return [...m.entries()].sort((x, y) => order[x[1].severity] - order[y[1].severity] || y[1].apps.size - x[1].apps.size);
}

export function toMarkdown(p: Portfolio): string {
  const out: string[] = [];
  const t = p.totals;
  out.push(`# Notes to Azure migration assessment`, '');
  out.push(`As of ${day(p.asOf)}. ${t.apps} applications, ${t.documents.toLocaleString('en-IN')} documents.`, '');
  out.push(`| Decision | Apps |`, `|---|---|`, `| Retire | ${t.retire} |`, `| Migrate | ${t.migrate} |`, `| Rebuild | ${t.rebuild} |`, `| **Total effort** | **${t.personDays} person-days** |`, '');

  out.push(`## Portfolio`, '', `| Application | Decision | Wave | Complexity | Critical / high risks | Effort (days) |`, `|---|---|---|---|---|---|`);
  for (const a of p.apps) {
    const c = a.findings.filter((f) => f.severity === 'critical').length;
    const h = a.findings.filter((f) => f.severity === 'high').length;
    out.push(`| ${md(a.app.title)} | ${cap(a.decision)} | ${a.wave ?? '-'} | ${a.complexity.level} (${a.complexity.score}) | ${c} / ${h} | ${a.effort.personDays} |`);
  }
  out.push('');

  out.push(`## Migration waves`, '');
  for (const w of p.waves) out.push(`- **Wave ${w.wave}:** ${w.apps.join(', ')}`);
  if (p.external.length) {
    out.push('', 'External dependencies (outside this portfolio):');
    for (const e of p.external) out.push(`- \`${e}\`: ${KNOWN_EXTERNAL[e] || 'confirm the owner and whether it migrates first'}`);
  }
  out.push('');

  out.push(`## Risks across the portfolio`, '', `| Risk | Severity | Apps | Hits |`, `|---|---|---|---|`);
  for (const [, r] of ruleCounts(p)) out.push(`| ${md(r.title)} | ${r.severity} | ${r.apps.size} | ${r.hits} |`);
  out.push('');

  for (const a of p.apps) out.push(...appMarkdown(a));
  out.push('## Method', '', ...METHOD.map((m) => `- ${m}`), '');
  return out.join('\n');
}

function appMarkdown(a: Assessment): string[] {
  const o: string[] = [];
  const x = a.app;
  o.push(`## ${x.title} (\`${x.path}\`)`, '');
  o.push(`**Decision: ${cap(a.decision)}.** ${a.reasons.map(cap).join('. ')}.`, '');
  o.push(`Inventory: ${x.forms.length} forms/subforms, ${x.views.length} views/folders, ${x.agents.length} agents, ${x.libraries.length} script libraries, ${x.documents.toLocaleString('en-IN')} documents. Data last changed ${day(x.dataModified)}; active users (90 days): ${a.usage.activeUsers90d ?? 'unknown'}.`, '');
  if (a.dependencies.length) o.push(`Reads from: ${a.dependencies.map((d) => `\`${d}\``).join(', ')}`, '');
  if (a.findings.length) {
    o.push(`| Severity | Risk | Element | Lines | Evidence | Azure approach |`, `|---|---|---|---|---|---|`);
    for (const f of a.findings) {
      o.push(`| ${f.severity} | ${md(f.title)} | ${md(`${f.elementKind} ${f.element}${f.event ? ` (${f.event})` : ''}`)} | ${f.lines.join(', ') || '-'} | \`${md(f.evidence)}\` | ${md(f.azure)} |`);
    }
    o.push('');
  }
  if (a.decision !== 'retire') {
    o.push(`<details><summary>Azure mapping</summary>`, '', `| Notes element | Name | Azure target | Note |`, `|---|---|---|---|`);
    for (const r of a.mapping) o.push(`| ${r.kind} | ${md(r.name)} | ${md(r.azure)} | ${md(r.note || '')} |`);
    o.push('', `</details>`, '');
  }
  o.push(`Effort: **${a.effort.totalHours} h (${a.effort.personDays} person-days)**`, '');
  for (const l of a.effort.lines) o.push(`- ${l.item}: ${l.hours} h`);
  o.push('');
  return o;
}

export const METHOD = [
  'Design is read from DXL exports (forms, fields, views, agents, script libraries, ACL); data counts and dates from <databaseinfo>.',
  'Usage (active users, criticality) comes from usage.json: the Domino catalog, activity logs or the business owner.',
  'Retire: no active users, or no data change for over a year with 5 or fewer users, unless the owner marks it critical.',
  'Rebuild: any critical blocker (Win32 DLL calls, Shell), high complexity, or 3+ high-severity risks.',
  'Migrate: everything else, onto the standard React + API + SQL template.',
  'Effort is a planning estimate: base hours per element plus remediation per risk, +20% testing, +15% contingency.',
  'Waves: an app moves no earlier than the databases it reads from (cross-database lookups).',
];

const SEV_COLOR: Record<string, string> = { critical: '#b42318', high: '#c4320a', medium: '#b54708', low: '#475467' };
const DEC_COLOR: Record<string, string> = { retire: '#475467', migrate: '#067647', rebuild: '#b42318' };

export function toHtml(p: Portfolio): string {
  const e = escapeHtml;
  const t = p.totals;
  const tile = (label: string, value: string | number, color = '#101828') => `<div class="tile"><div class="v" style="color:${color}">${e(value)}</div><div class="l">${e(label)}</div></div>`;
  const badge = (txt: string, color: string) => `<span class="badge" style="background:${color}">${e(txt)}</span>`;

  const rows = p.apps.map((a) => {
    const c = a.findings.filter((f) => f.severity === 'critical').length;
    const h = a.findings.filter((f) => f.severity === 'high').length;
    return `<tr><td><a href="#app-${e(a.app.replicaId || a.app.file)}">${e(a.app.title)}</a></td><td>${badge(cap(a.decision), DEC_COLOR[a.decision])}</td><td>${e(a.wave ?? '-')}</td><td>${e(a.complexity.level)} (${e(a.complexity.score)})</td><td>${c} / ${h}</td><td class="num">${e(a.effort.personDays)}</td></tr>`;
  }).join('');

  const risks = ruleCounts(p).map(([, r]) => `<tr><td>${e(r.title)}</td><td>${badge(r.severity, SEV_COLOR[r.severity])}</td><td class="num">${r.apps.size}</td><td class="num">${r.hits}</td></tr>`).join('');

  const waves = p.waves.map((w) => `<li><b>Wave ${w.wave}:</b> ${w.apps.map(e).join(', ')}</li>`).join('') +
    (p.external.length ? `</ul><p>External dependencies:</p><ul>${p.external.map((x) => `<li><code>${e(x)}</code>: ${e(KNOWN_EXTERNAL[x] || 'confirm the owner and whether it migrates first')}</li>`).join('')}` : '');

  const apps = p.apps.map((a) => {
    const x = a.app;
    const findings = a.findings.length ? `<table><thead><tr><th>Severity</th><th>Risk</th><th>Element</th><th>Lines</th><th>Evidence</th><th>Azure approach</th></tr></thead><tbody>${a.findings.map((f) =>
      `<tr><td>${badge(f.severity, SEV_COLOR[f.severity])}</td><td>${e(f.title)}</td><td>${e(f.elementKind)} <b>${e(f.element)}</b>${f.event ? ` <span class="muted">(${e(f.event)})</span>` : ''}</td><td>${e(f.lines.join(', ') || '-')}</td><td><code>${e(f.evidence)}</code></td><td>${e(f.azure)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No risks found.</p>';
    const mapping = a.decision === 'retire' ? '' : `<details><summary>Azure mapping (${a.mapping.length} elements)</summary><table><thead><tr><th>Notes element</th><th>Name</th><th>Azure target</th><th>Note</th></tr></thead><tbody>${a.mapping.map((r) => `<tr><td>${e(r.kind)}</td><td>${e(r.name)}</td><td>${e(r.azure)}</td><td class="muted">${e(r.note || '')}</td></tr>`).join('')}</tbody></table></details>`;
    const effort = `<details><summary>Effort: ${e(a.effort.totalHours)} h (${e(a.effort.personDays)} person-days)</summary><table><tbody>${a.effort.lines.map((l) => `<tr><td>${e(l.item)}</td><td class="num">${e(l.hours)} h</td></tr>`).join('')}</tbody></table></details>`;
    return `<section id="app-${e(x.replicaId || x.file)}"><h2>${e(x.title)} <code>${e(x.path)}</code> ${badge(cap(a.decision), DEC_COLOR[a.decision])}</h2>
<p>${a.reasons.map((r) => e(cap(r))).join('. ')}.</p>
<p class="muted">${x.forms.length} forms/subforms · ${x.views.length} views/folders · ${x.agents.length} agents · ${x.libraries.length} script libraries · ${e(x.documents.toLocaleString('en-IN'))} documents · data last changed ${e(day(x.dataModified))} · active users (90 days): ${e(a.usage.activeUsers90d ?? 'unknown')}${a.dependencies.length ? ` · reads from ${a.dependencies.map((d) => `<code>${e(d)}</code>`).join(', ')}` : ''}</p>
${findings}${mapping}${effort}</section>`;
  }).join('');

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Notes to Azure migration assessment</title>
<style>
body{font:14px/1.5 system-ui,Segoe UI,sans-serif;color:#101828;margin:0;background:#f9fafb}
main{max-width:1180px;margin:0 auto;padding:24px}
h1{font-size:24px;margin:0 0 4px}h2{font-size:18px;margin:0 0 8px}
section,.card{background:#fff;border:1px solid #eaecf0;border-radius:10px;padding:16px 20px;margin:16px 0}
.tiles{display:flex;gap:12px;flex-wrap:wrap}.tile{background:#fff;border:1px solid #eaecf0;border-radius:10px;padding:12px 16px;min-width:130px}
.tile .v{font-size:24px;font-weight:600}.tile .l{color:#667085;font-size:12px}
table{border-collapse:collapse;width:100%;margin:8px 0}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #eaecf0;vertical-align:top}
th{font-size:12px;color:#475467;font-weight:600}.num{text-align:right;font-variant-numeric:tabular-nums}
.badge{color:#fff;border-radius:999px;padding:1px 8px;font-size:12px;white-space:nowrap}
code{font:12px Consolas,monospace;background:#f2f4f7;padding:1px 4px;border-radius:4px;word-break:break-word}
.muted{color:#667085}summary{cursor:pointer;margin:8px 0;font-weight:600}a{color:#175cd3}
</style></head><body><main>
<h1>Notes to Azure migration assessment</h1>
<p class="muted">As of ${e(day(p.asOf))} · ${t.apps} applications · ${e(t.documents.toLocaleString('en-IN'))} documents</p>
<div class="tiles">${tile('Retire', t.retire, DEC_COLOR.retire)}${tile('Migrate', t.migrate, DEC_COLOR.migrate)}${tile('Rebuild', t.rebuild, DEC_COLOR.rebuild)}${tile('Person-days', t.personDays)}</div>
<div class="card"><h2>Portfolio</h2><table><thead><tr><th>Application</th><th>Decision</th><th>Wave</th><th>Complexity</th><th>Critical / high</th><th class="num">Effort (days)</th></tr></thead><tbody>${rows}</tbody></table></div>
<div class="card"><h2>Migration waves</h2><ul>${waves}</ul></div>
<div class="card"><h2>Risks across the portfolio</h2><table><thead><tr><th>Risk</th><th>Severity</th><th class="num">Apps</th><th class="num">Hits</th></tr></thead><tbody>${risks}</tbody></table></div>
${apps}
<div class="card"><h2>Method</h2><ul>${METHOD.map((m) => `<li>${e(m)}</li>`).join('')}</ul></div>
</main></body></html>`;
}

export function toJson(p: Portfolio): string {
  return JSON.stringify(p, (k, v) => (k === 'code' ? undefined : v), 2);
}
