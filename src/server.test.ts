import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { assessUpload, createApp } from './server.js';

const samples = join(import.meta.dirname, '..', 'samples');
const sampleFiles = () => readdirSync(samples).map((f) => ({ name: f, content: readFileSync(join(samples, f), 'utf8') }));

let server: Server;
let base = '';
before(async () => {
  server = createApp(samples).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => server.close());

test('upload rules: entities, file types, usage.json alone', () => {
  const dxl = "<?xml version='1.0'?><database title='T' path='t.nsf'><databaseinfo numberofdocuments='1'/></database>";
  assert.throws(() => assessUpload([{ name: 'a.dxl', content: `<!DOCTYPE x [<!ENTITY a "aaaa">]>${dxl}` }]), /entities are not allowed/);
  assert.throws(() => assessUpload([{ name: 'a.exe', content: dxl }]), /only .dxl/);
  assert.throws(() => assessUpload([{ name: 'usage.json', content: '{}' }]), /at least one .dxl/);
  assert.throws(() => assessUpload([{ name: 'usage.json', content: '{' }, { name: 'a.dxl', content: dxl }]), /not valid JSON/);
  assert.throws(() => assessUpload([{ name: 'a.dxl', content: '<note/>' }]), /a.dxl: .*not a DXL database/);
  assert.equal(assessUpload([{ name: 'a.dxl', content: dxl }]).totals.apps, 1);
});

test('GET / serves the upload page with security headers', async () => {
  const res = await fetch(base + '/');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Notes Migration Assessor/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(res.headers.get('content-security-policy'));
});

test('GET /sample renders the sample portfolio', async () => {
  const html = await (await fetch(base + '/sample')).text();
  assert.match(html, /Purchase Approvals/);
  assert.match(html, /Migration waves/);
});

test('POST /api/assess returns the report for uploaded files', async () => {
  const res = await fetch(base + '/api/assess', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ files: sampleFiles() }) });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.totals.apps, 7);
  assert.equal(body.totals.rebuild, 3);
  assert.match(body.markdown, /^# Notes to Azure migration assessment/);
  assert.ok(JSON.parse(body.json).apps.length === 7);
});

test('POST /api/assess rejects bad input with a message', async () => {
  const wrongType = await fetch(base + '/api/assess', { method: 'POST', body: 'x' });
  assert.equal(wrongType.status, 415);
  const bad = await fetch(base + '/api/assess', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ files: [] }) });
  assert.equal(bad.status, 422);
  assert.match((await bad.json()).error, /at least one/);
  const notJson = await fetch(base + '/api/assess', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
  assert.equal(notJson.status, 400);
});
