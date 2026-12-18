// Azure mapping, complexity, retire / migrate / rebuild decision, effort and migration waves.
import type { AppDesign, Assessment, Decision, EffortLine, Finding, MappingRow, Portfolio, Usage } from './model.js';
import { findRisks, findingHours } from './rules.js';

/** Well-known Domino databases and what replaces them. */
export const KNOWN_EXTERNAL: Record<string, string> = {
  'names.nsf': 'Domino Directory: Microsoft Entra ID users and groups via Microsoft Graph',
  'catalog.nsf': 'Domino catalog: the migration inventory itself',
  'log.nsf': 'Domino log: Azure Monitor / Log Analytics',
};

const DAY = 86_400_000;
const round = (n: number) => Math.round(n * 10) / 10;

export function azureMapping(app: AppDesign): MappingRow[] {
  const rows: MappingRow[] = [];
  rows.push({ kind: 'data', name: `${app.documents.toLocaleString('en-IN')} documents`, azure: 'Azure SQL Database / Azure Database for PostgreSQL (one table per main form, keyed by UNID)', note: 'Idempotent ETL from DXL with reconciliation counts' });
  for (const f of app.forms) {
    rows.push({ kind: f.kind, name: f.name, azure: f.kind === 'form' ? 'React form + REST endpoint (App Service) + table' : 'Shared React component', note: `${f.fields.length} fields` });
  }
  for (const v of app.views) {
    rows.push({ kind: v.folder ? 'folder' : 'view', name: v.name, azure: v.folder ? 'User-owned tags / saved filters' : 'SQL view or indexed query + React data grid', note: v.selection ? v.selection.replace(/\s+/g, ' ').slice(0, 80) : undefined });
  }
  for (const a of app.agents) {
    let azure = 'API endpoint behind a button (manual / menu agent)';
    if (a.trigger === 'scheduled') azure = 'Azure Functions timer trigger';
    else if (/mail/i.test(a.trigger)) azure = 'Logic Apps / Graph change notification';
    else if (/docnew|docupdate|docpaste|onsave/i.test(a.trigger)) azure = 'Azure Functions queue trigger fed by an outbox table';
    rows.push({ kind: 'agent', name: a.name, azure, note: `${a.trigger}${a.schedule ? ` (${a.schedule})` : ''}, ${a.language}, ${a.lines} lines` });
  }
  for (const l of app.libraries) rows.push({ kind: 'scriptlibrary', name: l.name, azure: 'Shared TypeScript module', note: `${l.lines} lines` });
  for (const p of app.pages) rows.push({ kind: 'page', name: p, azure: 'React route / static page' });
  const groups = app.acl.entries.filter((e) => !['-Default-', 'Anonymous'].includes(e.name) && !/server/i.test(e.type));
  rows.push({ kind: 'security', name: `ACL: ${groups.length} entries, ${app.acl.roles.length} roles`, azure: 'Entra ID groups + app roles; ACL level enforced in the API', note: app.acl.roles.join(' ') || undefined });
  return rows;
}

export function complexity(app: AppDesign, findings: Finding[]) {
  const fields = app.forms.reduce((n, f) => n + f.fields.length, 0);
  const codeLines = app.agents.reduce((n, a) => n + a.lines, 0) + app.libraries.reduce((n, l) => n + l.lines, 0);
  const weight = { critical: 8, high: 4, medium: 2, low: 0.5 };
  const score = round(
    app.forms.length * 2 + fields * 0.2 + app.views.length + app.agents.length * 3 + codeLines / 50 +
    findings.reduce((n, f) => n + weight[f.severity], 0),
  );
  const level: 'low' | 'medium' | 'high' = score < 15 ? 'low' : score < 40 ? 'medium' : 'high';
  return { score, level };
}

export function classify(app: AppDesign, usage: Usage, findings: Finding[], cx: { level: string }, asOf: Date): { decision: Decision; reasons: string[] } {
  const reasons: string[] = [];
  const idleDays = app.dataModified ? Math.floor((asOf.getTime() - app.dataModified.getTime()) / DAY) : undefined;
  const users = usage.activeUsers90d;
  const critical = usage.criticality === 'high';

  // Retiring needs evidence of no use. Without usage data an old app is only a candidate: someone must check the
  // Domino activity logs (or the database's User Activity) first, so it is assessed as if it were in use.
  if (users === undefined && idleDays !== undefined && idleDays > 365) {
    reasons.push(`no data change for ${idleDays} days, but usage is unknown: collect 90-day activity before retiring it`);
  }
  const unused = users === 0 || (users !== undefined && idleDays !== undefined && idleDays > 365 && users <= 5);
  if (unused && !critical) {
    if (users === 0) reasons.push('no active users in the last 90 days');
    if (idleDays !== undefined && idleDays > 365) reasons.push(`no data change for ${idleDays} days`);
    reasons.push('archive the data read-only (Blob Storage + JSON/PDF export) and decommission');
    return { decision: 'retire', reasons };
  }
  if (unused && critical) reasons.push('low activity, but the business owner marked it critical: not retired');

  const crit = findings.filter((f) => f.severity === 'critical');
  const high = findings.filter((f) => f.severity === 'high');
  if (crit.length) reasons.push(`critical blockers: ${[...new Set(crit.map((f) => f.rule))].join(', ')}`);
  if (cx.level === 'high') reasons.push('high design complexity');
  if (high.length >= 3) reasons.push(`${high.length} high-severity risks`);
  if (reasons.length && (crit.length || cx.level === 'high' || high.length >= 3)) {
    reasons.push('redesign as a custom React + API application rather than a like-for-like port');
    return { decision: 'rebuild', reasons };
  }

  reasons.push(`${cx.level} complexity, ${crit.length} critical and ${high.length} high risks`);
  reasons.push('move data and forms onto the standard Azure template (React + API + SQL) with little custom code');
  return { decision: 'migrate', reasons };
}

export function estimate(app: AppDesign, findings: Finding[], decision: Decision): { lines: EffortLine[]; totalHours: number; personDays: number } {
  const lines: EffortLine[] = [];
  const push = (item: string, hours: number) => { if (hours > 0) lines.push({ item, hours: round(hours) }); };

  if (decision === 'retire') {
    push('Read-only archive: export documents and attachments to Blob Storage', 8 + (app.documents / 20000) * 2);
    push('Owner sign-off and decommission', 2);
  } else {
    const k = decision === 'rebuild' ? 1.5 : 1;
    push('Data migration: ETL, validation, reconciliation', 8 + (app.documents / 10000) * 4);
    for (const f of app.forms) push(`${f.kind === 'form' ? 'Form' : 'Subform'} "${f.name}" (${f.fields.length} fields)`, (4 + 0.5 * f.fields.length) * k);
    const views = app.views.filter((v) => !v.folder).length;
    const folders = app.views.length - views;
    push(`${views} views as queries and grids`, views * 2 * k);
    push(`${folders} folders as tags`, folders);
    for (const a of app.agents) push(`Agent "${a.name}"`, (4 + a.lines / 20) * k);
    for (const l of app.libraries) push(`Script library "${l.name}"`, (l.lines / 30) * k);
    push('Security: Entra ID groups, app roles, ACL mapping', 4 + 2 * app.acl.roles.length);
    const riskHours = findings.reduce((n, f) => n + findingHours(f), 0);
    push(`Risk remediation (${findings.length} findings)`, riskHours);
    const build = lines.reduce((n, l) => n + l.hours, 0);
    push('Testing and user acceptance (20%)', build * 0.2);
    const sub = lines.reduce((n, l) => n + l.hours, 0);
    push('Contingency (15%)', sub * 0.15);
  }
  const totalHours = round(lines.reduce((n, l) => n + l.hours, 0));
  return { lines, totalHours, personDays: round(totalHours / 8) };
}

const base = (p: string) => p.replace(/\\/g, '/').split('/').pop()!.toLowerCase();

export function assessApp(app: AppDesign, usage: Usage = {}, asOf = new Date()): Assessment {
  const findings = findRisks(app);
  const dependencies = [...new Set(findings.filter((f) => f.rule === 'CROSS_DB' && f.target).map((f) => base(f.target!)))]
    .filter((d) => d !== base(app.path));
  const cx = complexity(app, findings);
  const { decision, reasons } = classify(app, usage, findings, cx, asOf);
  return { app, usage, findings, mapping: azureMapping(app), dependencies, complexity: cx, decision, reasons, effort: estimate(app, findings, decision) };
}

/**
 * Migration waves: an app moves no earlier than the apps it reads from, so a dependency is
 * already on Azure (with an API) when its consumers move. Cycles are broken by putting the
 * remaining apps in one final wave together.
 */
export function planWaves(apps: Assessment[]): { wave: number; apps: string[] }[] {
  const active = apps.filter((a) => a.decision !== 'retire');
  const byPath = new Map(active.map((a) => [base(a.app.path), a]));
  const wave = new Map<string, number>();
  let remaining = [...active];
  let n = 1;
  while (remaining.length) {
    const ready = remaining.filter((a) => a.dependencies.every((d) => !byPath.has(d) || wave.has(d)));
    const batch = ready.length ? ready : remaining; // cycle: move together
    for (const a of batch) wave.set(base(a.app.path), n);
    remaining = remaining.filter((a) => !batch.includes(a));
    n++;
  }
  for (const a of active) a.wave = wave.get(base(a.app.path));
  const out: { wave: number; apps: string[] }[] = [];
  for (const a of active) {
    let w = out.find((x) => x.wave === a.wave);
    if (!w) out.push((w = { wave: a.wave!, apps: [] }));
    w.apps.push(a.app.title);
  }
  return out.sort((x, y) => x.wave - y.wave);
}

export function assessPortfolio(designs: AppDesign[], usage: Record<string, Usage> = {}, asOf = new Date()): Portfolio {
  const apps = designs.map((d) => assessApp(d, usage[base(d.path)] || usage[d.file] || {}, asOf));
  const waves = planWaves(apps);
  const inPortfolio = new Set(apps.map((a) => base(a.app.path)));
  const external = [...new Set(apps.flatMap((a) => a.dependencies).filter((d) => !inPortfolio.has(d)))].sort();
  const count = (d: Decision) => apps.filter((a) => a.decision === d).length;
  return {
    asOf, apps, waves, external,
    totals: {
      apps: apps.length, retire: count('retire'), migrate: count('migrate'), rebuild: count('rebuild'),
      personDays: round(apps.reduce((n, a) => n + a.effort.personDays, 0)),
      documents: apps.reduce((n, a) => n + a.app.documents, 0),
    },
  };
}
