import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseDxl, parseDxlDate } from './dxl.js';
import { findRisks, stripLsComment } from './rules.js';
import { assessApp, assessPortfolio, planWaves } from './assess.js';
import { escapeHtml, toHtml, toMarkdown } from './report.js';
import type { AppDesign, Assessment } from './model.js';

const AS_OF = new Date('2026-12-17T00:00:00Z');

const x = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function dxl(body: string, o: { docs?: number; dataMod?: string; path?: string; acl?: string } = {}) {
  return `<?xml version='1.0'?><database xmlns='http://www.lotus.com/dxl' title='Test App' path='${o.path || 'test.nsf'}' replicaid='AAAA'>
<databaseinfo numberofdocuments='${o.docs ?? 100}'><datamodified><datetime>${o.dataMod || '20261201T100000,00+05'}</datetime></datamodified></databaseinfo>
${o.acl || "<acl><aclentry name='-Default-' default='true' level='noaccess'/></acl>"}
${body}</database>`;
}
const agent = (name: string, ls: string, trigger = 'scheduled') =>
  `<agent name='${name}'><trigger type='${trigger}'/><code event='action'><lotusscript>${x(ls)}</lotusscript></code></agent>`;
const rules = (app: AppDesign) => findRisks(app).map((f) => f.rule);

test('parses forms, fields, views, agents, libraries and ACL from DXL', () => {
  const app = parseDxl(dxl(`
<form name='Request'><body><richtext><par><field name='Subject' type='text' kind='editable'/></par>
<par><field name='Readers' type='readers' kind='computed'><code event='defaultvalue'><formula>"[Admin]"</formula></code></field></par></richtext></body></form>
<subform name='Audit'><body><richtext><par><field name='Editor' type='names'/></par></richtext></body></subform>
<view name='All' showresponsehierarchy='true'><code event='selection'><formula>SELECT @All</formula></code><column itemname='Subject'/><column itemname='Status'/></view>
<folder name='Mine'><code event='selection'><formula>SELECT @False</formula></code></folder>
${agent('Nightly', 'Sub Initialize\n  Print "hi"\nEnd Sub')}
<scriptlibrary name='Lib'><code event='library'><lotusscript>Function A\nEnd Function</lotusscript></code></scriptlibrary>`, {
    acl: "<acl><role>[Admin]</role><aclentry name='-Default-' default='true' level='noaccess'/><aclentry name='Admins' level='manager' type='persongroup'><role>[Admin]</role></aclentry></acl>",
  }));
  assert.equal(app.title, 'Test App');
  assert.equal(app.documents, 100);
  assert.deepEqual(app.forms.map((f) => [f.name, f.kind, f.fields.length]), [['Request', 'form', 2], ['Audit', 'subform', 1]]);
  assert.equal(app.forms[0].fields[1].type, 'readers');
  assert.deepEqual(app.views.map((v) => [v.name, v.folder, v.columns, v.responseHierarchy]), [['All', false, 2, true], ['Mine', true, 0, false]]);
  assert.equal(app.views[0].selection, 'SELECT @All');
  assert.deepEqual(app.agents.map((a) => [a.name, a.trigger, a.language, a.lines]), [['Nightly', 'scheduled', 'lotusscript', 3]]);
  assert.equal(app.libraries[0].name, 'Lib');
  assert.deepEqual(app.acl.roles, ['[Admin]']);
  assert.deepEqual(app.acl.entries[1], { name: 'Admins', level: 'manager', type: 'persongroup', roles: ['[Admin]'] });
  assert.ok(app.code.some((c) => c.event === 'field Readers defaultvalue'), 'field formulas are labelled with the field');
});

test('rejects a file that is not a DXL database', () => {
  assert.throws(() => parseDxl('<note/>', 'x.dxl'), /not a DXL database/);
});

test('parses DXL datetimes', () => {
  assert.equal(parseDxlDate('20240311T101500,00+05')?.toISOString(), '2024-03-11T10:15:00.000Z');
  assert.equal(parseDxlDate('garbage'), undefined);
});

test('UI-bound code is flagged, but not inside comments', () => {
  const ui = parseDxl(dxl(agent('A', 'Dim ws As New NotesUIWorkspace\nMessagebox "x"')));
  const f = findRisks(ui).find((r) => r.rule === 'UI_BOUND')!;
  assert.equal(f.occurrences, 2);
  assert.deepEqual(f.lines, [1, 2]);
  const commented = parseDxl(dxl(agent('A', "' Dim ws As New NotesUIWorkspace\nREM Messagebox\nPrint \"it's fine\"")));
  assert.deepEqual(rules(commented), []);
  assert.equal(stripLsComment('x = "it\'s" \' note'), 'x = "it\'s" ');
});

test('@DbLookup is cross-database only when it names another database', () => {
  const form = (formula: string) => `<form name='F'><body><richtext><par><field name='X' type='text' kind='computed'><code event='defaultvalue'><formula>${x(formula)}</formula></code></field></par></richtext></body></form>`;
  const local = parseDxl(dxl(form('@DbLookup("":"NoCache"; ""; "(ByKey)"; Key; 2)')));
  assert.deepEqual(rules(local), []);
  const other = parseDxl(dxl(form('@DbLookup("":"NoCache"; "CN=Hub/O=Acme":"hr/dir.nsf"; "(ByKey)"; Key; 2)')));
  const f = findRisks(other).find((r) => r.rule === 'CROSS_DB')!;
  assert.equal(f.target, 'hr/dir.nsf');
  assert.ok(rules(other).includes('HARDCODED_SERVER'));
  const computed = parseDxl(dxl(form('@DbColumn(""; DirDb; "(All)"; 1)')));
  assert.equal(findRisks(computed)[0].target, '(computed)');
});

test('LotusScript cross-database access records the target', () => {
  const app = parseDxl(dxl(agent('A', 'Set db = s.GetDatabase("", "names.nsf")\nSet cur = s.GetDatabase("", "")')));
  const f = findRisks(app).filter((r) => r.rule === 'CROSS_DB');
  assert.equal(f.length, 1);
  assert.equal(f[0].target, 'names.nsf');
});

test('Win32, COM, Shell, file I/O and mail are flagged with severities', () => {
  const app = parseDxl(dxl(agent('Export', [
    'Declare Function GetTickCount Lib "kernel32" () As Long',
    'Set xl = CreateObject("Excel.Application")',
    'Call Shell("notepad.exe", 1)',
    'Open "C:\\temp\\a.txt" For Output As #1',
    'Call memo.Send(False)',
  ].join('\n'))));
  const got = Object.fromEntries(findRisks(app).map((f) => [f.rule, f.severity]));
  assert.deepEqual(got, { WIN32_API: 'critical', SHELL_EXEC: 'critical', COM_AUTOMATION: 'high', FILE_IO: 'medium', MAIL_SEND: 'medium' });
});

test('design rules: Readers/Authors, rich text, mail-in agents, open ACL', () => {
  const app = parseDxl(dxl(`
<form name='Doc'><body><richtext><par><field name='R' type='readers'/><field name='A' type='authors'/><field name='Body' type='richtext'/></par></richtext></body></form>
${agent('MailIn', 'Print 1', 'newmail')}`, { acl: "<acl><aclentry name='-Default-' default='true' level='editor'/></acl>" }));
  const r = findRisks(app);
  assert.equal(r.find((f) => f.rule === 'READERS_AUTHORS')?.evidence, 'R (readers), A (authors)');
  assert.ok(r.some((f) => f.rule === 'RICH_TEXT'));
  assert.ok(r.some((f) => f.rule === 'MAIL_IN'));
  assert.equal(r.find((f) => f.rule === 'OPEN_ACL')?.evidence, '-Default-: editor');
});

test('retire when unused, unless the owner marks it critical', () => {
  const idle = parseDxl(dxl('', { dataMod: '20230101T000000,00+05' }));
  assert.equal(assessApp(idle, { activeUsers90d: 2 }, AS_OF).decision, 'retire');
  assert.equal(assessApp(idle, { activeUsers90d: 0, criticality: 'high' }, AS_OF).decision, 'migrate');
  const busy = parseDxl(dxl('', { dataMod: '20261210T000000,00+05' }));
  assert.equal(assessApp(busy, { activeUsers90d: 0 }, AS_OF).decision, 'retire');
  assert.equal(assessApp(busy, { activeUsers90d: 50 }, AS_OF).decision, 'migrate');
});

test('old data but no usage figures: not retired, flagged for a usage check', () => {
  const idle = parseDxl(dxl('', { dataMod: '20230101T000000,00+05' }));
  const a = assessApp(idle, {}, AS_OF);
  assert.equal(a.decision, 'migrate');
  assert.ok(a.reasons.some((r) => r.includes('usage is unknown')));
});

test('LotusScript: %REM blocks are comments; {..} and |..| strings may hold quotes and span lines', () => {
  const remBlock = parseDxl(dxl(agent('A', '%REM\n  Notes: we used to Declare Function GetTickCount Lib "kernel32" () As Long\n%END REM\nPrint 1')));
  assert.deepEqual(rules(remBlock), []);
  // An apostrophe inside {...} is not a comment, so the Shell call after it is still found (and on the right line).
  const braces = parseDxl(dxl(agent('A', 'msg = {It\'s line one\nand it\'s line two} : Call Shell("cmd.exe /c del x")')));
  const shell = findRisks(braces).find((f) => f.rule === 'SHELL_EXEC');
  assert.deepEqual(shell?.lines, [2]);
  const bars = parseDxl(dxl(agent('A', 'msg = |Don\'t || stop| : Call Shell("x")')));
  assert.ok(rules(bars).includes('SHELL_EXEC'));
  assert.equal(stripLsComment('x = |it\'s| \' note'), "x = |it's| ");
});

test('a critical blocker forces rebuild, and effort grows with it', () => {
  const simple = parseDxl(dxl(agent('A', 'Print 1')));
  const blocked = parseDxl(dxl(agent('A', 'Declare Function F Lib "user32" () As Long')));
  const s = assessApp(simple, { activeUsers90d: 10 }, AS_OF);
  const b = assessApp(blocked, { activeUsers90d: 10 }, AS_OF);
  assert.equal(s.decision, 'migrate');
  assert.equal(b.decision, 'rebuild');
  assert.ok(b.reasons[0].includes('WIN32_API'));
  assert.ok(b.effort.totalHours > s.effort.totalHours);
  assert.equal(b.effort.personDays, Math.round((b.effort.totalHours / 8) * 10) / 10);
});

test('waves: an app moves after the apps it reads from; cycles move together', () => {
  const mk = (path: string, deps: string[]): Assessment =>
    ({ app: { path, title: path }, dependencies: deps, decision: 'migrate' } as unknown as Assessment);
  const w = planWaves([mk('a.nsf', ['b.nsf']), mk('b.nsf', ['names.nsf']), mk('c.nsf', [])]);
  assert.deepEqual(w, [{ wave: 1, apps: ['b.nsf', 'c.nsf'] }, { wave: 2, apps: ['a.nsf'] }]);
  const cyc = planWaves([mk('a.nsf', ['b.nsf']), mk('b.nsf', ['a.nsf'])]);
  assert.deepEqual(cyc, [{ wave: 1, apps: ['a.nsf', 'b.nsf'] }]);
});

test('HTML report escapes everything taken from the design', () => {
  assert.equal(escapeHtml(`<img src=x onerror="a('b')">&`), '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;');
  const evil = parseDxl(dxl(`<form name='&lt;script&gt;alert(1)&lt;/script&gt;'><body><richtext><par><field name='B' type='richtext'/></par></richtext></body></form>`));
  const html = toHtml(assessPortfolio([evil], {}, AS_OF));
  assert.ok(!html.includes('<script>alert(1)'));
  assert.ok(html.includes('&lt;script&gt;alert(1)'));
});

test('sample portfolio: expected decisions, waves and external dependencies', () => {
  const dir = join(import.meta.dirname, '..', 'samples');
  const files = readdirSync(dir).filter((f) => f.endsWith('.dxl'));
  const designs = files.map((f) => parseDxl(readFileSync(join(dir, f), 'utf8'), f));
  const usage = JSON.parse(readFileSync(join(dir, 'usage.json'), 'utf8'));
  const p = assessPortfolio(designs, usage, AS_OF);
  const decision = Object.fromEntries(p.apps.map((a) => [a.app.path, a.decision]));
  assert.deepEqual(decision, {
    'apps/coms.nsf': 'rebuild', 'apps/it-discussion.nsf': 'retire', 'apps/doclib.nsf': 'migrate',
    'apps/hr-directory.nsf': 'migrate', 'apps/hr-leave.nsf': 'rebuild', 'apps/projtrack2019.nsf': 'retire', 'apps/purchase.nsf': 'rebuild',
  });
  const wave = Object.fromEntries(p.apps.map((a) => [a.app.path, a.wave]));
  assert.equal(wave['apps/hr-directory.nsf'], 1);
  assert.equal(wave['apps/hr-leave.nsf'], 2, 'HR Leave reads the directory, so it moves after it');
  assert.deepEqual(p.external, ['budgets.nsf', 'coms-archive.nsf', 'names.nsf']);
  assert.ok(toMarkdown(p).includes('## Migration waves'));
});

test('data exports: documents are counted and the latest change is used', () => {
  const app = parseDxl(dxl(`
<document form='Request'><noteinfo unid='A1'><modified><datetime>20250101T100000,00+05</datetime></modified></noteinfo></document>
<document form='Request'><noteinfo unid='A2'><modified><datetime>20260301T100000,00+05</datetime></modified></noteinfo></document>`)
    .replace(/<databaseinfo[\s\S]*?<\/databaseinfo>/, ''));
  assert.equal(app.documents, 2);
  assert.equal(app.dataModified?.toISOString().slice(0, 10), '2026-03-01');
});
