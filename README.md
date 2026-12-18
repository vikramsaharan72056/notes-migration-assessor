# Notes Migration Assessor

Assesses a portfolio of HCL (Lotus) Notes / Domino applications for migration to Azure.
It reads DXL design exports, finds what will be hard to move, maps every design element to
an Azure target, decides **retire / migrate / rebuild** per application, estimates effort,
and plans migration waves. Output: an HTML report, a Markdown report and JSON.

This is the step before a migration such as
[COMS to IEFMS](https://github.com/vikramsaharan72056/notes-azure-lab): decide what moves, in what order, and how
much work it is.

```bash
npm install
npm run samples    # writes 7 sample DXL exports + usage.json into samples/
npm run assess     # writes reports/assessment.{html,md,json}
npm test           # 21 tests
npm run typecheck
```

Your own exports: `npx tsx src/cli.ts <folder with .dxl files> <output folder> [--as-of=YYYY-MM-DD]`.

## Web app

```bash
npm run dev                      # http://localhost:8080
docker build -t notes-migration-assessor . && docker run -p 8080:8080 notes-migration-assessor
```

- `/` upload DXL exports (and optionally `usage.json`), see the report, download Markdown or JSON
- `/sample` the sample portfolio report
- `POST /api/assess` with `{ "files": [{ "name": "app.dxl", "content": "<xml...>" }] }`

Uploads are processed in memory and never stored; up to 50 files / 25 MB. XML with custom entities is
refused (no entity-expansion attacks). The report is shown in a sandboxed iframe and every value from the
design is HTML-escaped. CI (`.github/workflows/ci.yml`) runs the tests, smoke-tests the container and
publishes `ghcr.io/vikramsaharan72056/notes-migration-assessor`; `deploy/docker-compose.yml` runs it on a server.

## Input

**DXL design export**, one file per database. On a Domino server: Domino Designer, or
`NotesDXLExporter` from an agent, or the `DXLExporter` in the Java/C++ toolkit. The assessor
reads:

| DXL element | Used for |
|---|---|
| `<databaseinfo numberofdocuments>`, `<datamodified>` | data volume and last activity (from `<document>` notes if it is a data export) |
| `<form>`, `<subform>` and their `<field type kind>` | inventory, Readers/Authors security, rich text |
| `<view>`, `<folder>`, selection formula, `showresponsehierarchy` | queries to rebuild, response documents |
| `<agent>` and `<trigger type>` | scheduled / menu / on-save / mail-in agents |
| `<scriptlibrary>` | shared LotusScript |
| `<code event>` with `<lotusscript>` / `<formula>` / `<javaproject>` | the risk scan, with line numbers |
| `<acl>`, `<aclentry level type>`, `<role>` | security mapping |

**usage.json** (optional) adds what the design cannot tell: active users in the last 90 days
(Domino catalog / activity logging / `log.nsf`), business owner and criticality.

```json
{ "hr-leave.nsf": { "activeUsers90d": 640, "businessOwner": "HR", "criticality": "high" } }
```

## Risk rules

LotusScript is scanned line by line after comments are removed: `'` to the end of the line, `REM`
statements and `%REM ... %END REM` blocks. String literals are respected in all three LotusScript forms
(`"..."`, and `{...}` / `|...|`, which may span lines), so an apostrophe inside a string is not mistaken
for a comment. Formulas have `REM {...}` removed. Repeated hits in one element become one finding with
all line numbers. The rules are pattern matches: they find what to look at, and a person confirms it.

| Rule | Severity | What it catches | Azure approach |
|---|---|---|---|
| WIN32_API | critical | `Declare Function ... Lib "kernel32"` | replace with a library or drop it |
| SHELL_EXEC | critical | `Shell(...)` | container job |
| UI_BOUND | high | `NotesUIWorkspace`, `NotesUIDocument`, `Messagebox`, `@Prompt`, `@DialogBox`, `@Command` | rebuild in React, rule behind the API |
| CROSS_DB | high | `@DbLookup`/`@DbColumn` naming another database, `GetDatabase`, `New NotesDatabase` | API of the owning app or shared reference table; sets wave order |
| READERS_AUTHORS | high | `readers` / `authors` fields | row-level security in API + SQL |
| MAIL_IN | high | agents triggered by new mail | Logic Apps / Graph change notifications |
| COM_AUTOMATION | high | `CreateObject("Excel.Application")` | server-side library in a Function |
| JAVA_LSX | high | Java agents, LS2J, `UseLSX` | port or container |
| MAIL_SEND | medium | `@MailSend`, `doc.Send` | Communication Services Email / Graph sendMail via an outbox |
| RICH_TEXT | medium | rich text / attachments | Blob Storage + sanitised HTML |
| RESPONSE_DOCS | medium | response hierarchy, `@IsResponseDoc`, `.Responses` | `parent_id` foreign key, keep `$REF` |
| FILE_IO | medium | `Open ... For Output`, `Kill`, `FileCopy` | Blob Storage |
| DYNAMIC_CODE | medium | `Evaluate`, `Execute` | port to TypeScript |
| NOTES_INI | medium | `GetEnvironmentString`, `Environ()`, `@Environment` | App Configuration |
| OPEN_ACL | medium | `-Default-` / `Anonymous` above No Access | deny by default, Entra ID groups |
| HARDCODED_SERVER | low | `CN=Hub01/O=Acme` in code | configuration |
| DOCLINKS | low | `AppendDocLink`, `@URLOpen`, `notes://` | app URLs keyed by UNID |

## Azure mapping

| Notes | Azure |
|---|---|
| documents | Azure SQL / PostgreSQL table per main form, keyed by UNID; idempotent ETL |
| form | React form + REST endpoint on App Service |
| view | SQL view or indexed query + data grid |
| folder | user-owned tags / saved filters |
| scheduled agent | Azure Functions timer trigger |
| on-save / new-document agent | Functions queue trigger fed by an outbox table |
| menu agent | API endpoint behind a button |
| mail-in agent | Logic Apps / Graph change notification |
| script library | shared TypeScript module |
| ACL, roles | Entra ID groups and app roles, enforced in the API |
| `names.nsf` | Entra ID via Microsoft Graph |

## Decision rules

1. **Retire** when there are no active users, or no data change for over a year with 5 or
   fewer users, unless the owner marked it critical. Data goes to a read-only archive in Blob Storage.
   An application with old data but **no usage figures** is not retired: it is flagged so someone
   checks its activity first.
2. **Rebuild** when there is a critical blocker, high complexity, or 3+ high-severity risks.
3. **Migrate** everything else onto the standard React + API + SQL template.

Complexity score: 2 per form, 0.2 per field, 1 per view, 3 per agent, 1 per 50 lines of code,
plus 8 / 4 / 2 / 0.5 per critical / high / medium / low finding. Below 15 is low, below 40 medium.

## Effort model

Planning estimate, not a quote. The hour figures below are starting assumptions, not measurements:
on a real programme you calibrate them against the first one or two applications you actually move,
then re-run the assessment. Data migration 8 h + 4 h per 10,000 documents; form 4 h +
0.5 h per field; view 2 h; agent 4 h + 1 h per 20 lines; library 1 h per 30 lines; security
4 h + 2 h per role; each finding its rule's hours (+25% per repeat). Rebuild multiplies build
items by 1.5. Then +20% testing and +15% contingency. Retire: archive 8 h + 2 h per 20,000
documents, plus 2 h sign-off.

## Waves

Cross-database lookups form a dependency graph. An application moves no earlier than the
databases it reads from, so its data source already has an API on Azure when it moves.
Dependencies outside the portfolio (e.g. `names.nsf`, `budgets.nsf`) are listed separately.
Cycles move together in one wave.

## Sample portfolio result

| Application | Decision | Wave | Why |
|---|---|---|---|
| Complaint and Operations Management (COMS) | rebuild | 2 | 7 high risks: UI-bound code, Readers/Authors, mail-in, cross-db |
| HR Leave Requests | rebuild | 2 | reads Employee Directory; UI-bound prompts |
| Purchase Approvals | rebuild | 1 | Win32 DLL call and Shell (critical) |
| Employee Directory | migrate | 1 | simple; reads `names.nsf` (becomes Entra ID) |
| Policy Document Library | migrate | 1 | rich text and responses only |
| IT Team Discussion | retire | - | no users in 90 days, idle since 2023 |
| Project Tracker 2019 | retire | - | idle since 2021, 3 users |

## Layout

```
src/dxl.ts           DXL -> AppDesign (forms, fields, views, agents, libraries, ACL, code)
src/rules.ts         risk rules and the line scanner
src/assess.ts        Azure mapping, complexity, decision, effort, waves
src/report.ts        HTML / Markdown / JSON
src/cli.ts           command line
src/server.ts        web app (upload + sample report), src/web.ts the page, src/serve.ts the entry point
src/make-samples.ts  sample portfolio generator
src/assessor.test.ts tests
```
