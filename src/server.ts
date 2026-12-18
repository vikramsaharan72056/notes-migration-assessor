// Web front end: the sample portfolio report, and an upload form that assesses your own DXL exports.
// No dependencies beyond the assessor itself (node:http). All URLs are relative, so it works under a path prefix.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDxl } from './dxl.js';
import { assessPortfolio } from './assess.js';
import { escapeHtml, toHtml, toJson, toMarkdown } from './report.js';
import type { Usage } from './model.js';
import { indexPage } from './web.js';

export const LIMITS = { files: 50, bytes: 25 * 1024 * 1024 };

export interface UploadedFile { name: string; content: string }

/** Assess uploaded files. Throws Error with a user-facing message on bad input. */
export function assessUpload(files: UploadedFile[], asOf = new Date()) {
  if (!Array.isArray(files) || files.length === 0) throw new Error('Add at least one .dxl file.');
  if (files.length > LIMITS.files) throw new Error(`At most ${LIMITS.files} files per assessment.`);
  let usage: Record<string, Usage> = {};
  const designs = [];
  for (const f of files) {
    if (typeof f?.name !== 'string' || typeof f?.content !== 'string') throw new Error('Each file needs a name and text content.');
    if (f.name.toLowerCase() === 'usage.json') {
      try { usage = JSON.parse(f.content); } catch { throw new Error('usage.json is not valid JSON.'); }
      continue;
    }
    if (!f.name.toLowerCase().endsWith('.dxl') && !f.name.toLowerCase().endsWith('.xml')) throw new Error(`${f.name}: only .dxl / .xml design exports and usage.json are accepted.`);
    // DXL never needs custom entities; refusing them rules out entity-expansion attacks.
    if (/<!ENTITY/i.test(f.content)) throw new Error(`${f.name}: custom XML entities are not allowed.`);
    try { designs.push(parseDxl(f.content, f.name)); } catch (e) { throw new Error(`${f.name}: ${(e as Error).message}`); }
  }
  if (!designs.length) throw new Error('Add at least one .dxl file (usage.json alone is not enough).');
  return assessPortfolio(designs, usage, asOf);
}

function sampleReport(dir: string) {
  if (!existsSync(dir)) return '<p>No sample portfolio in this build.</p>';
  const files = readdirSync(dir).filter((f) => f.endsWith('.dxl') || f === 'usage.json').map((f) => ({ name: f, content: readFileSync(join(dir, f), 'utf8') }));
  return toHtml(assessUpload(files));
}

function readBody(req: IncomingMessage, max: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > max) { reject(Object.assign(new Error('Upload too large (25 MB limit).'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-src 'self' blob: data:; img-src 'self' data:",
};

function send(res: ServerResponse, status: number, type: string, body: string) {
  res.writeHead(status, { 'content-type': type, ...SECURITY_HEADERS });
  res.end(body);
}

export function createApp(samplesDir = join(process.cwd(), 'samples')) {
  let sample: string | undefined;
  return createServer(async (req, res) => {
    const path = (req.url || '/').split('?')[0];
    try {
      if (req.method === 'GET' && path === '/') return send(res, 200, 'text/html; charset=utf-8', indexPage());
      if (req.method === 'GET' && path === '/healthz') return send(res, 200, 'text/plain', 'ok\n');
      if (req.method === 'GET' && path === '/sample') {
        sample ??= sampleReport(samplesDir);
        return send(res, 200, 'text/html; charset=utf-8', sample);
      }
      if (req.method === 'POST' && path === '/api/assess') {
        if (!(req.headers['content-type'] || '').includes('application/json')) return send(res, 415, 'application/json', JSON.stringify({ error: 'Send JSON.' }));
        const body = JSON.parse(await readBody(req, LIMITS.bytes));
        const p = assessUpload(body.files);
        return send(res, 200, 'application/json', JSON.stringify({ totals: p.totals, html: toHtml(p), markdown: toMarkdown(p), json: toJson(p) }));
      }
      send(res, 404, 'text/plain', 'Not found\n');
    } catch (e) {
      const status = (e as { status?: number }).status || (e instanceof SyntaxError ? 400 : 422);
      send(res, status, 'application/json', JSON.stringify({ error: escapeHtml((e as Error).message) }));
    }
  });
}
