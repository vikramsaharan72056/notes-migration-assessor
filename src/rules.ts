// Migration risk rules. Code rules run line by line over LotusScript and formula code;
// design rules look at fields, agents, views and the ACL.
import type { AppDesign, CodeBlock, CodeLanguage, Finding, Severity } from './model.js';

interface CodeRule {
  id: string;
  title: string;
  severity: Severity;
  langs: CodeLanguage[];
  pattern: RegExp;
  azure: string;
  hours: number;
  /** Optional: refine a match, return false to ignore it, or a string to record a dependency target. */
  refine?: (m: RegExpExecArray) => boolean | string;
}

const LS: CodeLanguage[] = ['lotusscript'];
const F: CodeLanguage[] = ['formula'];
const ALL: CodeLanguage[] = ['lotusscript', 'formula', 'javascript'];

/** Picks the database out of an @DbLookup/@DbColumn server:database argument. "" means the current database. */
function formulaDbTarget(arg: string): string | false {
  const a = arg.trim();
  if (a === '""' || a === '') return false;
  const quoted = [...a.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  if (quoted.length === 0) return '(computed)';
  const db = quoted[quoted.length - 1];
  if (db === '') return false;
  // A replica ID (16 hex chars, optional colon) is still another database.
  return db.toLowerCase();
}

export const CODE_RULES: CodeRule[] = [
  {
    id: 'UI_BOUND', title: 'UI-bound LotusScript (Notes client classes and dialogs)', severity: 'high', langs: LS,
    pattern: /\b(NotesUIWorkspace|NotesUIDocument|NotesUIView|NotesUIDatabase|Messagebox|MsgBox|Inputbox)\b/i,
    azure: 'Rebuild the interaction in the React front end; move the business rule behind the API', hours: 10,
  },
  {
    id: 'UI_BOUND', title: 'UI-bound formula (@Prompt, @DialogBox, @PickList, @Command)', severity: 'high', langs: F,
    pattern: /@(Prompt|DialogBox|PickList|Command)\b/i,
    azure: 'Rebuild the interaction in the React front end; move the business rule behind the API', hours: 6,
  },
  {
    id: 'CROSS_DB', title: 'Cross-database @DbLookup / @DbColumn', severity: 'high', langs: F,
    pattern: /@Db(Lookup|Column)\s*\(\s*"[^"]*"(?:\s*:\s*"[^"]*")?\s*;\s*([^;]+);/i,
    refine: (m) => formulaDbTarget(m[2]),
    azure: 'Call the owning app\'s API, or read a shared reference table in Azure SQL / PostgreSQL', hours: 8,
  },
  {
    id: 'CROSS_DB', title: 'Cross-database access from LotusScript', severity: 'high', langs: LS,
    pattern: /(?:GetDatabase|New\s+NotesDatabase|\.Open)\s*\(\s*("[^"]*"|\w+)\s*,\s*("[^"]*"|\w+)\s*\)/i,
    refine: (m) => (m[2].startsWith('"') ? m[2].slice(1, -1).toLowerCase() || false : '(computed)'),
    azure: 'Call the owning app\'s API, or read a shared reference table in Azure SQL / PostgreSQL', hours: 8,
  },
  {
    id: 'MAIL_SEND', title: 'Agent or event sends mail', severity: 'medium', langs: F,
    pattern: /@MailSend\b/i,
    azure: 'Azure Communication Services Email or Microsoft Graph sendMail from an Azure Function (outbox table)', hours: 4,
  },
  {
    id: 'MAIL_SEND', title: 'Agent or event sends mail', severity: 'medium', langs: LS,
    pattern: /\.Send\b|\bSendTo\b.*\bReplaceItemValue\b/i,
    azure: 'Azure Communication Services Email or Microsoft Graph sendMail from an Azure Function (outbox table)', hours: 4,
  },
  {
    id: 'WIN32_API', title: 'Win32 DLL call (Declare ... Lib)', severity: 'critical', langs: LS,
    pattern: /^\s*Declare\s+(?:Function|Sub)\s+\w+\s+Lib\s+"([^"]+)"/i,
    azure: 'No Azure equivalent: replace with a Node/.NET library or remove the dependency', hours: 24,
  },
  {
    id: 'COM_AUTOMATION', title: 'COM / OLE automation (CreateObject, GetObject)', severity: 'high', langs: LS,
    pattern: /\b(?:CreateObject|GetObject)\s*\(\s*"([^"]+)"/i,
    azure: 'Server-side library in an Azure Function (e.g. ExcelJS instead of Excel.Application)', hours: 12,
  },
  {
    id: 'SHELL_EXEC', title: 'Runs a local program (Shell)', severity: 'critical', langs: LS,
    pattern: /\bShell\s*\(/i,
    azure: 'Remove process execution; move the work to a container job (Azure Container Apps job)', hours: 16,
  },
  {
    id: 'FILE_IO', title: 'Server or client file system access', severity: 'medium', langs: LS,
    pattern: /\bOpen\s+.+\s+For\s+(?:Input|Output|Append|Binary|Random)\b|\b(?:Kill|FileCopy|MkDir|Dir\$?)\s*\(?\s*"/i,
    azure: 'Azure Blob Storage instead of local paths', hours: 4,
  },
  {
    id: 'DYNAMIC_CODE', title: 'Dynamic code (Evaluate / Execute)', severity: 'medium', langs: LS,
    pattern: /\bEvaluate\s*\(|^\s*Execute\b/i,
    azure: 'Port the embedded formula or script to TypeScript', hours: 3,
  },
  {
    id: 'JAVA_LSX', title: 'Java agent, LS2J or LSX extension', severity: 'high', langs: ['lotusscript', 'java'],
    pattern: /\bUseLSX\b|\bLS2J\b|^Java class/i,
    azure: 'Port to Node/TypeScript or wrap as a container service', hours: 10,
  },
  {
    id: 'NOTES_INI', title: 'notes.ini / environment settings', severity: 'medium', langs: ALL,
    pattern: /\b(?:GetEnvironmentString|GetEnvironmentValue|SetEnvironmentVar)\b|\bEnviron\$?\s*\(|@(?:Set)?Environment\b/i,
    azure: 'Azure App Configuration / App Settings', hours: 2,
  },
  {
    id: 'HARDCODED_SERVER', title: 'Hard-coded Domino server or hierarchical name', severity: 'low', langs: ALL,
    pattern: /CN=[^"/]+\/(?:OU=[^"/]+\/)*O=[^"]+/i,
    azure: 'Move to configuration (App Settings / Key Vault references)', hours: 1,
  },
  {
    id: 'RESPONSE_DOCS', title: 'Response document hierarchy', severity: 'medium', langs: ALL,
    pattern: /@(?:IsResponseDoc|AllDescendants|AllChildren)\b|\.MakeResponse\b|\.Responses\b/i,
    azure: 'Model as a parent_id foreign key; preserve $REF during migration', hours: 3,
  },
  {
    id: 'DOCLINKS', title: 'Doclinks / Notes URLs', severity: 'low', langs: ALL,
    pattern: /\bAppendDocLink\b|@URLOpen\b|notes:\/\//i,
    azure: 'Rewrite to application URLs keyed by the original UNID', hours: 1,
  },
];

/**
 * Removes LotusScript comments from a block of code and keeps every line (so line numbers stay right):
 *   ' comment to the end of the line     REM statement     %REM ... %END REM block (Designer writes these)
 * String literals are respected. LotusScript has three kinds: "..." (one line), {...} and |...| (both may span
 * lines); inside a string, a doubled delimiter ("" || }}) stands for the character itself.
 */
export function stripLsComments(text: string): string {
  const out: string[] = [];
  let inRemBlock = false;
  let closer: string | null = null; // the character that ends the string we are in
  for (const line of text.split(/\r?\n/)) {
    if (!closer) {
      if (inRemBlock) {
        if (/^\s*%END\s*REM\b/i.test(line)) inRemBlock = false;
        out.push('');
        continue;
      }
      if (/^\s*%REM\b/i.test(line)) {
        inRemBlock = true;
        out.push('');
        continue;
      }
      if (/^\s*REM\b/i.test(line)) {
        out.push('');
        continue;
      }
    }
    let kept = '';
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (closer) {
        kept += c;
        if (c === closer) {
          if (line[i + 1] === closer) kept += line[++i];
          else closer = null;
        }
        continue;
      }
      if (c === "'") break;
      if (c === '"') closer = '"';
      else if (c === '{') closer = '}';
      else if (c === '|') closer = '|';
      kept += c;
    }
    if (closer === '"') closer = null; // "..." strings end with the line
    out.push(kept);
  }
  return out.join('\n');
}

/** One line (kept for callers that work line by line). */
export const stripLsComment = (line: string): string => stripLsComments(line);

/** Removes formula comments REM {...} / REM "..."; . */
export function stripFormulaComments(text: string): string {
  return text.replace(/REM\s*\{[^}]*\};?/gi, (m) => m.replace(/[^\n]/g, ' ')).replace(/REM\s*"[^"]*";?/gi, (m) => m.replace(/[^\n]/g, ' '));
}

function scanBlock(block: CodeBlock, add: (f: Omit<Finding, 'occurrences' | 'lines'>, line: number) => void) {
  const text =
    block.language === 'formula' ? stripFormulaComments(block.text) : block.language === 'lotusscript' ? stripLsComments(block.text) : block.text;
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    for (const rule of CODE_RULES) {
      if (!rule.langs.includes(block.language)) continue;
      const m = rule.pattern.exec(line);
      if (!m) continue;
      let target: string | undefined;
      if (rule.refine) {
        const r = rule.refine(m);
        if (r === false) continue;
        if (typeof r === 'string') target = r;
      }
      add({
        rule: rule.id, title: rule.title, severity: rule.severity,
        element: block.owner, elementKind: block.ownerKind, event: block.event,
        evidence: line.trim().slice(0, 140), azure: rule.azure, hours: rule.hours, target,
      }, i + 1);
    }
  });
}

/** Design-level rules: things visible in the structure, not the code. */
function scanDesign(app: AppDesign, add: (f: Omit<Finding, 'occurrences' | 'lines'>, line: number) => void) {
  for (const form of app.forms) {
    const sec = form.fields.filter((f) => f.type === 'readers' || f.type === 'authors');
    if (sec.length) {
      add({
        rule: 'READERS_AUTHORS', title: 'Readers / Authors fields (document-level security)', severity: 'high',
        element: form.name, elementKind: form.kind,
        evidence: sec.map((f) => `${f.name} (${f.type})`).join(', '),
        azure: 'Row-level access in the API and database (e.g. can_read / can_edit checks, Entra ID groups)', hours: 10,
      }, 0);
    }
    const rich = form.fields.filter((f) => f.type === 'richtext' || f.type === 'richtextlite');
    if (rich.length) {
      add({
        rule: 'RICH_TEXT', title: 'Rich text and attachments', severity: 'medium',
        element: form.name, elementKind: form.kind,
        evidence: rich.map((f) => f.name).join(', '),
        azure: 'Attachments to Azure Blob Storage; rich text converted to sanitised HTML', hours: 4,
      }, 0);
    }
  }
  for (const agent of app.agents) {
    if (/mail/i.test(agent.trigger)) {
      add({
        rule: 'MAIL_IN', title: 'Mail-triggered agent (mail-in database)', severity: 'high',
        element: agent.name, elementKind: 'agent', evidence: `trigger: ${agent.trigger}`,
        azure: 'Logic Apps or a Microsoft Graph change notification on a shared mailbox', hours: 12,
      }, 0);
    }
  }
  for (const view of app.views) {
    if (view.responseHierarchy) {
      add({
        rule: 'RESPONSE_DOCS', title: 'Response document hierarchy', severity: 'medium',
        element: view.name, elementKind: view.folder ? 'folder' : 'view', evidence: 'view shows response hierarchy',
        azure: 'Model as a parent_id foreign key; preserve $REF during migration', hours: 3,
      }, 0);
    }
  }
  const open = app.acl.entries.filter((e) => (e.name === '-Default-' || /^anonymous$/i.test(e.name)) && e.level !== 'noaccess');
  if (open.length) {
    add({
      rule: 'OPEN_ACL', title: 'Default or Anonymous ACL access above No Access', severity: 'medium',
      element: 'ACL', elementKind: 'acl', evidence: open.map((e) => `${e.name}: ${e.level}`).join(', '),
      azure: 'Deny by default; grant through Entra ID groups and app roles', hours: 2,
    }, 0);
  }
}

/** Runs every rule; repeated hits of one rule in one element become one finding with several lines. */
export function findRisks(app: AppDesign): Finding[] {
  const byKey = new Map<string, Finding>();
  const add = (f: Omit<Finding, 'occurrences' | 'lines'>, line: number) => {
    const key = `${f.rule}|${f.elementKind}|${f.element}|${f.target || ''}`;
    const prev = byKey.get(key);
    if (prev) {
      prev.occurrences++;
      if (line && !prev.lines.includes(line)) prev.lines.push(line);
      return;
    }
    byKey.set(key, { ...f, occurrences: 1, lines: line ? [line] : [] });
  };
  for (const block of app.code) scanBlock(block, add);
  scanDesign(app, add);
  const order: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  return [...byKey.values()].sort((a, b) => order[a.severity] - order[b.severity] || a.rule.localeCompare(b.rule) || a.element.localeCompare(b.element));
}

/** Hours for a finding: full hours for the first hit, a quarter more for each repeat. */
export function findingHours(f: Finding): number {
  return f.hours * (1 + 0.25 * (f.occurrences - 1));
}
