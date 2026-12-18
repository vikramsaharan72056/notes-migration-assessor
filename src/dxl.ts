// Reads a Domino DXL design export into an AppDesign.
import { XMLParser } from 'fast-xml-parser';
import type { AclEntry, AgentInfo, AppDesign, CodeBlock, CodeLanguage, ElementKind, FieldInfo, FormInfo, LibraryInfo, ViewInfo } from './model.js';

const ARRAYS = new Set(['document', 'form', 'subform', 'view', 'folder', 'agent', 'scriptlibrary', 'page', 'aclentry', 'role', 'code', 'field', 'column', 'par']);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  isArray: (name) => ARRAYS.has(name),
});

type Node = Record<string, any>;

/** All descendants named `tag`, without descending into a match. */
export function collect(node: unknown, tag: string, out: Node[] = []): Node[] {
  if (Array.isArray(node)) {
    for (const n of node) collect(n, tag, out);
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === tag) for (const x of Array.isArray(v) ? v : [v]) out.push(typeof x === 'object' ? x : { '#text': x });
      else if (!k.startsWith('@_')) collect(v, tag, out);
    }
  }
  return out;
}

function text(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(text).join('\n');
  if (typeof v === 'object') return text((v as Node)['#text']);
  return String(v);
}

/** DXL datetime like 20240311T101500,00+05 (date part is enough here). */
export function parseDxlDate(s: string | undefined): Date | undefined {
  const m = /^(\d{4})(\d{2})(\d{2})T?(\d{2})?(\d{2})?(\d{2})?/.exec((s || '').trim());
  if (!m) return undefined;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)));
}

function codeBlocks(el: Node, owner: string, ownerKind: ElementKind): CodeBlock[] {
  const out: CodeBlock[] = [];
  // Field formulas (default value, input validation, ...) are labelled with the field name.
  const fieldOf = new Map<Node, string>();
  for (const fld of collect(el, 'field')) for (const c of collect(fld, 'code')) fieldOf.set(c, fld['@_name']);
  for (const c of collect(el, 'code')) {
    const ev = c['@_event'] || 'unknown';
    const event = fieldOf.has(c) ? `field ${fieldOf.get(c)} ${ev}` : ev;
    const langs: [CodeLanguage, string][] = [
      ['lotusscript', 'lotusscript'], ['formula', 'formula'], ['javascript', 'javascript'], ['java', 'javaproject'],
    ];
    for (const [language, tag] of langs) {
      if (c[tag] === undefined) continue;
      out.push({ owner, ownerKind, event, language, text: language === 'java' ? `Java class ${c[tag]?.['@_class'] || ''}` : text(c[tag]) });
    }
  }
  return out;
}

const lineCount = (s: string) => s.split(/\r?\n/).filter((l) => l.trim() && !/^\s*'/.test(l)).length;

export function parseDxl(xml: string, file = 'inline.dxl'): AppDesign {
  const doc = parser.parse(xml);
  const db: Node = doc.database;
  if (!db) throw new Error(`${file}: not a DXL database export (no <database> root)`);

  const info: Node = db.databaseinfo || {};
  const design: AppDesign = {
    file,
    title: db['@_title'] || file,
    path: db['@_path'] || file,
    replicaId: db['@_replicaid'] || info['@_replicaid'] || '',
    documents: Number(info['@_numberofdocuments'] || 0),
    dataModified: parseDxlDate(text(info.datamodified?.datetime)),
    designModified: parseDxlDate(text(info.designmodified?.datetime)),
    forms: [], views: [], agents: [], libraries: [], pages: [],
    acl: { entries: [], roles: [] },
    code: [],
  };

  // Data exports carry <document> notes instead of (or as well as) <databaseinfo> counts.
  const docs: Node[] = db.document || [];
  if (!info['@_numberofdocuments'] && docs.length) design.documents = docs.length;
  if (!design.dataModified && docs.length) {
    const times = docs.map((d) => parseDxlDate(text(d.noteinfo?.modified?.datetime))?.getTime() || 0);
    const latest = Math.max(...times);
    if (latest > 0) design.dataModified = new Date(latest);
  }

  for (const kind of ['form', 'subform'] as const) {
    for (const f of db[kind] || []) {
      const name = f['@_name'];
      const seen = new Map<string, FieldInfo>();
      for (const fld of collect(f, 'field')) {
        const n = fld['@_name'];
        if (n && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), { name: n, type: fld['@_type'] || 'text', kind: fld['@_kind'] || 'editable' });
      }
      design.forms.push({ name, kind, fields: [...seen.values()] } satisfies FormInfo);
      design.code.push(...codeBlocks(f, name, kind));
    }
  }

  for (const kind of ['view', 'folder'] as const) {
    for (const v of db[kind] || []) {
      const name = v['@_name'];
      const blocks = codeBlocks(v, name, kind);
      const selection = blocks.find((b) => b.event === 'selection')?.text.trim() || '';
      design.views.push({
        name, folder: kind === 'folder', selection,
        columns: (v.column || []).length,
        responseHierarchy: v['@_showresponsehierarchy'] === 'true',
      } satisfies ViewInfo);
      design.code.push(...blocks);
    }
  }

  for (const a of db.agent || []) {
    const name = a['@_name'];
    const blocks = codeBlocks(a, name, 'agent');
    const trig: Node = a.trigger || {};
    const sched: Node | undefined = trig.schedule;
    design.agents.push({
      name,
      trigger: trig['@_type'] || 'unknown',
      schedule: sched ? [sched['@_type'], sched['@_runserver']].filter(Boolean).join(' on ') : undefined,
      language: blocks[0]?.language || 'formula',
      lines: blocks.reduce((n, b) => n + lineCount(b.text), 0),
    } satisfies AgentInfo);
    design.code.push(...blocks);
  }

  for (const l of db.scriptlibrary || []) {
    const name = l['@_name'];
    const blocks = codeBlocks(l, name, 'scriptlibrary');
    design.libraries.push({ name, language: blocks[0]?.language || 'lotusscript', lines: blocks.reduce((n, b) => n + lineCount(b.text), 0) } satisfies LibraryInfo);
    design.code.push(...blocks);
  }

  for (const p of db.page || []) {
    design.pages.push(p['@_name']);
    design.code.push(...codeBlocks(p, p['@_name'], 'page'));
  }

  const acl: Node = db.acl || {};
  design.acl.roles = (acl.role || []).map(text).map((r: string) => r.trim()).filter(Boolean);
  design.acl.entries = (acl.aclentry || []).map((e: Node): AclEntry => ({
    name: e['@_name'],
    level: e['@_level'] || 'noaccess',
    type: e['@_type'] || (e['@_default'] === 'true' ? 'default' : 'unspecified'),
    roles: (e.role || []).map(text).map((r: string) => r.trim()),
  }));

  return design;
}
