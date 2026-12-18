# Notes to Azure migration assessment

As of 2026-12-17. 7 applications, 40,810 documents.

| Decision | Apps |
|---|---|
| Retire | 2 |
| Migrate | 2 |
| Rebuild | 3 |
| **Total effort** | **88.2 person-days** |

## Portfolio

| Application | Decision | Wave | Complexity | Critical / high risks | Effort (days) |
|---|---|---|---|---|---|
| Complaint and Operations Management (COMS) | Rebuild | 2 | high (67.5) | 0 / 7 | 32.4 |
| IT Team Discussion | Retire | - | low (14) | 0 / 0 | 1.3 |
| Policy Document Library | Migrate | 1 | low (13.4) | 0 / 0 | 7.2 |
| Employee Directory | Migrate | 1 | low (14.8) | 0 / 1 | 7.5 |
| HR Leave Requests | Rebuild | 2 | medium (28) | 0 / 3 | 15.9 |
| Project Tracker 2019 | Retire | - | low (9) | 0 / 0 | 1.3 |
| Purchase Approvals | Rebuild | 1 | high (47.3) | 2 / 3 | 22.6 |

## Migration waves

- **Wave 1:** Policy Document Library, Employee Directory, Purchase Approvals
- **Wave 2:** Complaint and Operations Management (COMS), HR Leave Requests

External dependencies (outside this portfolio):
- `budgets.nsf`: confirm the owner and whether it migrates first
- `coms-archive.nsf`: confirm the owner and whether it migrates first
- `names.nsf`: Domino Directory: Microsoft Entra ID users and groups via Microsoft Graph

## Risks across the portfolio

| Risk | Severity | Apps | Hits |
|---|---|---|---|
| Runs a local program (Shell) | critical | 1 | 1 |
| Win32 DLL call (Declare ... Lib) | critical | 1 | 1 |
| Cross-database lookups (@DbLookup / @DbColumn, GetDatabase) | high | 4 | 6 |
| Readers / Authors fields (document-level security) | high | 3 | 3 |
| UI-bound code (Notes client classes, dialogs, @Prompt, @Command) | high | 2 | 7 |
| Mail-triggered agent (mail-in database) | high | 1 | 1 |
| COM / OLE automation (CreateObject, GetObject) | high | 1 | 1 |
| Rich text and attachments | medium | 5 | 8 |
| Agent or event sends mail | medium | 4 | 5 |
| Response document hierarchy | medium | 3 | 6 |
| Dynamic code (Evaluate / Execute) | medium | 1 | 1 |
| Default or Anonymous ACL access above No Access | medium | 1 | 1 |
| Server or client file system access | medium | 1 | 1 |
| notes.ini / environment settings | medium | 1 | 2 |
| Hard-coded Domino server or hierarchical name | low | 3 | 4 |
| Doclinks / Notes URLs | low | 1 | 1 |

## Complaint and Operations Management (COMS) (`apps/coms.nsf`)

**Decision: Rebuild.** High design complexity. 7 high-severity risks. Redesign as a custom React + API application rather than a like-for-like port.

Inventory: 3 forms/subforms, 4 views/folders, 4 agents, 1 script libraries, 18,400 documents. Data last changed 2026-12-16; active users (90 days): 210.

Reads from: `coms-archive.nsf`, `names.nsf`, `hr-directory.nsf`

| Severity | Risk | Element | Lines | Evidence | Azure approach |
|---|---|---|---|---|---|
| high | Cross-database access from LotusScript | agent Archive Closed (action) | 3 | `Dim arch As New NotesDatabase("CN=Hub01/O=Acme", "apps/coms-archive.nsf")` | Call the owning app's API, or read a shared reference table in Azure SQL / PostgreSQL |
| high | Cross-database access from LotusScript | scriptlibrary CommonLib (library) | 4 | `Set nab = s.GetDatabase("", "names.nsf")` | Call the owning app's API, or read a shared reference table in Azure SQL / PostgreSQL |
| high | Cross-database @DbLookup / @DbColumn | form Request (field Department defaultvalue) | 1 | `@DbLookup("":"NoCache"; "":"apps/hr-directory.nsf"; "(ByName)"; @UserName; "Department")` | Call the owning app's API, or read a shared reference table in Azure SQL / PostgreSQL |
| high | Mail-triggered agent (mail-in database) | agent Process Incoming Mail | - | `trigger: newmail` | Logic Apps or a Microsoft Graph change notification on a shared mailbox |
| high | Readers / Authors fields (document-level security) | form Request | - | `DocReaders (readers), DocAuthors (authors)` | Row-level access in the API and database (e.g. can_read / can_edit checks, Entra ID groups) |
| high | UI-bound LotusScript (Notes client classes and dialogs) | agent Assign To Me (action) | 2, 3 | `Dim ws As New NotesUIWorkspace` | Rebuild the interaction in the React front end; move the business rule behind the API |
| high | UI-bound LotusScript (Notes client classes and dialogs) | form Request (querysave) | 1, 3 | `Sub Querysave(Source As NotesUIDocument, Continue As Variant)` | Rebuild the interaction in the React front end; move the business rule behind the API |
| medium | Dynamic code (Evaluate / Execute) | scriptlibrary CommonLib (library) | 14 | `r = Evaluate({@BusinessDays(} & Cstr(d1) & {; } & Cstr(d2) & {)})` | Port the embedded formula or script to TypeScript |
| medium | Agent or event sends mail | agent Escalate Overdue (action) | 16 | `Call memo.Send(False)` | Azure Communication Services Email or Microsoft Graph sendMail from an Azure Function (outbox table) |
| medium | Response document hierarchy | agent Archive Closed (action) | 12 | `Set kids = doc.Responses` | Model as a parent_id foreign key; preserve $REF during migration |
| medium | Response document hierarchy | view By Category (selection) | 1 | `SELECT Form = "Request" \| @IsResponseDoc` | Model as a parent_id foreign key; preserve $REF during migration |
| medium | Rich text and attachments | form Request | - | `Body` | Attachments to Azure Blob Storage; rich text converted to sanitised HTML |
| medium | Rich text and attachments | form Response | - | `Comment` | Attachments to Azure Blob Storage; rich text converted to sanitised HTML |
| low | Doclinks / Notes URLs | scriptlibrary CommonLib (library) | 19 | `Call rt.AppendDocLink(doc, "Open request")` | Rewrite to application URLs keyed by the original UNID |
| low | Hard-coded Domino server or hierarchical name | agent Archive Closed (action) | 3 | `Dim arch As New NotesDatabase("CN=Hub01/O=Acme", "apps/coms-archive.nsf")` | Move to configuration (App Settings / Key Vault references) |
| low | Hard-coded Domino server or hierarchical name | agent Escalate Overdue (action) | 15 | `Call memo.AppendItemValue("Principal", "CN=COMS Robot/O=Acme")` | Move to configuration (App Settings / Key Vault references) |

<details><summary>Azure mapping</summary>

| Notes element | Name | Azure target | Note |
|---|---|---|---|
| data | 18,400 documents | Azure SQL Database / Azure Database for PostgreSQL (one table per main form, keyed by UNID) | Idempotent ETL from DXL with reconciliation counts |
| form | Request | React form + REST endpoint (App Service) + table | 10 fields |
| form | Response | React form + REST endpoint (App Service) + table | 2 fields |
| subform | AuditInfo | Shared React component | 2 fields |
| view | By Status | SQL view or indexed query + React data grid | SELECT Form = "Request" |
| view | Overdue | SQL view or indexed query + React data grid | SELECT Form = "Request" & Status != "Closed" & DueDate < @Today |
| view | By Category | SQL view or indexed query + React data grid | SELECT Form = "Request" \| @IsResponseDoc |
| folder | My Favourites | User-owned tags / saved filters | SELECT @False |
| agent | Escalate Overdue | Azure Functions timer trigger | scheduled (daily on CN=Hub01/O=Acme), lotusscript, 21 lines |
| agent | Archive Closed | Azure Functions timer trigger | scheduled (weekly on CN=Hub01/O=Acme), lotusscript, 14 lines |
| agent | Assign To Me | API endpoint behind a button (manual / menu agent) | actionsmenu, lotusscript, 7 lines |
| agent | Process Incoming Mail | Logic Apps / Graph change notification | newmail, formula, 1 lines |
| scriptlibrary | CommonLib | Shared TypeScript module | 18 lines |
| security | ACL: 4 entries, 3 roles | Entra ID groups + app roles; ACL level enforced in the API | [Admin] [Approver] [Registry] |

</details>

Effort: **259.3 h (32.4 person-days)**

- Data migration: ETL, validation, reconciliation: 15.4 h
- Form "Request" (10 fields): 13.5 h
- Form "Response" (2 fields): 7.5 h
- Subform "AuditInfo" (2 fields): 7.5 h
- 3 views as queries and grids: 9 h
- 1 folders as tags: 1 h
- Agent "Escalate Overdue": 7.6 h
- Agent "Archive Closed": 7.1 h
- Agent "Assign To Me": 6.5 h
- Agent "Process Incoming Mail": 6.1 h
- Script library "CommonLib": 0.9 h
- Security: Entra ID groups, app roles, ACL mapping: 10 h
- Risk remediation (16 findings): 95.8 h
- Testing and user acceptance (20%): 37.6 h
- Contingency (15%): 33.8 h

## IT Team Discussion (`apps/it-discussion.nsf`)

**Decision: Retire.** No active users in the last 90 days. No data change for 1304 days. Archive the data read-only (Blob Storage + JSON/PDF export) and decommission.

Inventory: 2 forms/subforms, 1 views/folders, 0 agents, 0 script libraries, 3,600 documents. Data last changed 2023-05-22; active users (90 days): 0.

| Severity | Risk | Element | Lines | Evidence | Azure approach |
|---|---|---|---|---|---|
| medium | Default or Anonymous ACL access above No Access | acl ACL | - | `-Default-: author, Anonymous: reader` | Deny by default; grant through Entra ID groups and app roles |
| medium | Response document hierarchy | view All Documents | - | `view shows response hierarchy` | Model as a parent_id foreign key; preserve $REF during migration |
| medium | Rich text and attachments | form MainTopic | - | `Body` | Attachments to Azure Blob Storage; rich text converted to sanitised HTML |
| medium | Rich text and attachments | form Response | - | `Body` | Attachments to Azure Blob Storage; rich text converted to sanitised HTML |

Effort: **10.4 h (1.3 person-days)**

- Read-only archive: export documents and attachments to Blob Storage: 8.4 h
- Owner sign-off and decommission: 2 h

## Policy Document Library (`apps/doclib.nsf`)

**Decision: Migrate.** Low complexity, 0 critical and 0 high risks. Move data and forms onto the standard Azure template (React + API + SQL) with little custom code.

Inventory: 2 forms/subforms, 2 views/folders, 0 agents, 0 script libraries, 1,150 documents. Data last changed 2026-11-28; active users (90 days): 300.

| Severity | Risk | Element | Lines | Evidence | Azure approach |
|---|---|---|---|---|---|
| medium | Response document hierarchy | view By Category (selection) | 1 | `SELECT Form = "Document" \| @AllDescendants` | Model as a parent_id foreign key; preserve $REF during migration |
| medium | Rich text and attachments | form Comment | - | `Comment` | Attachments to Azure Blob Storage; rich text converted to sanitised HTML |
| medium | Rich text and attachments | form Document | - | `Body` | Attachments to Azure Blob Storage; rich text converted to sanitised HTML |

<details><summary>Azure mapping</summary>

| Notes element | Name | Azure target | Note |
|---|---|---|---|
| data | 1,150 documents | Azure SQL Database / Azure Database for PostgreSQL (one table per main form, keyed by UNID) | Idempotent ETL from DXL with reconciliation counts |
| form | Document | React form + REST endpoint (App Service) + table | 5 fields |
| form | Comment | React form + REST endpoint (App Service) + table | 2 fields |
| view | By Category | SQL view or indexed query + React data grid | SELECT Form = "Document" \| @AllDescendants |
| view | Due For Review | SQL view or indexed query + React data grid | SELECT Form = "Document" & ReviewDate < @Adjust(@Today; 0; 1; 0; 0; 0; 0) |
| security | ACL: 2 entries, 1 roles | Entra ID groups + app roles; ACL level enforced in the API | [Admin] |

</details>

Effort: **57.7 h (7.2 person-days)**

- Data migration: ETL, validation, reconciliation: 8.5 h
- Form "Document" (5 fields): 6.5 h
- Form "Comment" (2 fields): 5 h
- 2 views as queries and grids: 4 h
- Security: Entra ID groups, app roles, ACL mapping: 6 h
- Risk remediation (3 findings): 11.8 h
- Testing and user acceptance (20%): 8.4 h
- Contingency (15%): 7.5 h

## Employee Directory (`apps/hr-directory.nsf`)

**Decision: Migrate.** Low complexity, 0 critical and 1 high risks. Move data and forms onto the standard Azure template (React + API + SQL) with little custom code.

Inventory: 1 forms/subforms, 2 views/folders, 1 agents, 0 script libraries, 2,900 documents. Data last changed 2026-12-17; active users (90 days): 900.

Reads from: `names.nsf`

| Severity | Risk | Element | Lines | Evidence | Azure approach |
|---|---|---|---|---|---|
| high | Cross-database access from LotusScript | agent Nightly Directory Sync (action) | 4 | `Set nab = s.GetDatabase("CN=Hub01/O=Acme", "names.nsf")` | Call the owning app's API, or read a shared reference table in Azure SQL / PostgreSQL |
| medium | Rich text and attachments | form Person | - | `Photo` | Attachments to Azure Blob Storage; rich text converted to sanitised HTML |
| low | Hard-coded Domino server or hierarchical name | agent Nightly Directory Sync (action) | 4 | `Set nab = s.GetDatabase("CN=Hub01/O=Acme", "names.nsf")` | Move to configuration (App Settings / Key Vault references) |

<details><summary>Azure mapping</summary>

| Notes element | Name | Azure target | Note |
|---|---|---|---|
| data | 2,900 documents | Azure SQL Database / Azure Database for PostgreSQL (one table per main form, keyed by UNID) | Idempotent ETL from DXL with reconciliation counts |
| form | Person | React form + REST endpoint (App Service) + table | 6 fields |
| view | (ByName) | SQL view or indexed query + React data grid | SELECT Form = "Person" |
| view | By Department | SQL view or indexed query + React data grid | SELECT Form = "Person" |
| agent | Nightly Directory Sync | Azure Functions timer trigger | scheduled (daily on CN=Hub01/O=Acme), lotusscript, 7 lines |
| security | ACL: 2 entries, 1 roles | Entra ID groups + app roles; ACL level enforced in the API | [Admin] |

</details>

Effort: **60.1 h (7.5 person-days)**

- Data migration: ETL, validation, reconciliation: 9.2 h
- Form "Person" (6 fields): 7 h
- 2 views as queries and grids: 4 h
- Agent "Nightly Directory Sync": 4.4 h
- Security: Entra ID groups, app roles, ACL mapping: 6 h
- Risk remediation (3 findings): 13 h
- Testing and user acceptance (20%): 8.7 h
- Contingency (15%): 7.8 h

## HR Leave Requests (`apps/hr-leave.nsf`)

**Decision: Rebuild.** 3 high-severity risks. Redesign as a custom React + API application rather than a like-for-like port.

Inventory: 1 forms/subforms, 2 views/folders, 2 agents, 0 script libraries, 9,800 documents. Data last changed 2026-12-17; active users (90 days): 640.

Reads from: `hr-directory.nsf`

| Severity | Risk | Element | Lines | Evidence | Azure approach |
|---|---|---|---|---|---|
| high | Cross-database @DbLookup / @DbColumn | form LeaveRequest (field Manager defaultvalue) | 1 | `@DbLookup("":"NoCache"; "":"apps/hr-directory.nsf"; "(ByName)"; @UserName; "Manager")` | Call the owning app's API, or read a shared reference table in Azure SQL / PostgreSQL |
| high | Readers / Authors fields (document-level security) | form LeaveRequest | - | `Approvers (authors)` | Row-level access in the API and database (e.g. can_read / can_edit checks, Entra ID groups) |
| high | UI-bound LotusScript (Notes client classes and dialogs) | form LeaveRequest (queryopen) | 1, 3 | `Sub Queryopen(Source As NotesUIDocument, Mode As Integer, Isnewdoc As Variant, Continue As Variant)` | Rebuild the interaction in the React front end; move the business rule behind the API |
| medium | Agent or event sends mail | agent Notify Manager (action) | 6 | `Call doc.Send(False, doc.Manager)` | Azure Communication Services Email or Microsoft Graph sendMail from an Azure Function (outbox table) |
| medium | Agent or event sends mail | agent Yearly Balance Reset (action) | 1 | `SELECT Form = "Balance"; FIELD Used := 0; @MailSend("HR Team"; ""; ""; "Balances reset"; ""; "")` | Azure Communication Services Email or Microsoft Graph sendMail from an Azure Function (outbox table) |

<details><summary>Azure mapping</summary>

| Notes element | Name | Azure target | Note |
|---|---|---|---|
| data | 9,800 documents | Azure SQL Database / Azure Database for PostgreSQL (one table per main form, keyed by UNID) | Idempotent ETL from DXL with reconciliation counts |
| form | LeaveRequest | React form + REST endpoint (App Service) + table | 9 fields |
| view | Pending Approval | SQL view or indexed query + React data grid | SELECT Form = "LeaveRequest" & Status = "Submitted" |
| view | By Employee | SQL view or indexed query + React data grid | SELECT Form = "LeaveRequest" |
| agent | Notify Manager | Azure Functions queue trigger fed by an outbox table | docupdate, lotusscript, 8 lines |
| agent | Yearly Balance Reset | Azure Functions timer trigger | scheduled (yearly on CN=Hub01/O=Acme), formula, 1 lines |
| security | ACL: 2 entries, 2 roles | Entra ID groups + app roles; ACL level enforced in the API | [Admin] [HRManager] |

</details>

Effort: **127.5 h (15.9 person-days)**

- Data migration: ETL, validation, reconciliation: 11.9 h
- Form "LeaveRequest" (9 fields): 12.8 h
- 2 views as queries and grids: 6 h
- Agent "Notify Manager": 6.6 h
- Agent "Yearly Balance Reset": 6.1 h
- Security: Entra ID groups, app roles, ACL mapping: 8 h
- Risk remediation (5 findings): 41 h
- Testing and user acceptance (20%): 18.5 h
- Contingency (15%): 16.6 h

## Project Tracker 2019 (`apps/projtrack2019.nsf`)

**Decision: Retire.** No data change for 2127 days. Archive the data read-only (Blob Storage + JSON/PDF export) and decommission.

Inventory: 1 forms/subforms, 1 views/folders, 1 agents, 0 script libraries, 760 documents. Data last changed 2021-02-18; active users (90 days): 3.

| Severity | Risk | Element | Lines | Evidence | Azure approach |
|---|---|---|---|---|---|
| medium | Agent or event sends mail | agent Weekly Status Mail (action) | 1 | `SELECT Form = "Project" & Status = "Late"; @MailSend(PM; ""; ""; "Project late: " + Name; ""; "")` | Azure Communication Services Email or Microsoft Graph sendMail from an Azure Function (outbox table) |

Effort: **10.1 h (1.3 person-days)**

- Read-only archive: export documents and attachments to Blob Storage: 8.1 h
- Owner sign-off and decommission: 2 h

## Purchase Approvals (`apps/purchase.nsf`)

**Decision: Rebuild.** Critical blockers: SHELL_EXEC, WIN32_API. High design complexity. 3 high-severity risks. Redesign as a custom React + API application rather than a like-for-like port.

Inventory: 1 forms/subforms, 1 views/folders, 2 agents, 0 script libraries, 4,200 documents. Data last changed 2026-12-15; active users (90 days): 85.

Reads from: `budgets.nsf`

| Severity | Risk | Element | Lines | Evidence | Azure approach |
|---|---|---|---|---|---|
| critical | Runs a local program (Shell) | agent Export To Excel (action) | 14 | `Call Shell("cmd /c copy C:\Exports\po.csv \\fileserver\finance\", 0)` | Remove process execution; move the work to a container job (Azure Container Apps job) |
| critical | Win32 DLL call (Declare ... Lib) | agent Export To Excel (action) | 1 | `Declare Function GetUserNameA Lib "advapi32.dll" (Byval buf As String, size As Long) As Long` | No Azure equivalent: replace with a Node/.NET library or remove the dependency |
| high | COM / OLE automation (CreateObject, GetObject) | agent Export To Excel (action) | 5 | `Set xl = CreateObject("Excel.Application")` | Server-side library in an Azure Function (e.g. ExcelJS instead of Excel.Application) |
| high | Cross-database @DbLookup / @DbColumn | form PurchaseOrder (field Budget defaultvalue) | 1 | `@DbLookup("":"NoCache"; "CN=Fin01/O=Acme":"finance/budgets.nsf"; "(ByCentre)"; CostCentre; 3)` | Call the owning app's API, or read a shared reference table in Azure SQL / PostgreSQL |
| high | Readers / Authors fields (document-level security) | form PurchaseOrder | - | `ApproverList (authors)` | Row-level access in the API and database (e.g. can_read / can_edit checks, Entra ID groups) |
| medium | Server or client file system access | agent Export To Excel (action) | 11 | `Open "C:\Exports\po.csv" For Output As #1` | Azure Blob Storage instead of local paths |
| medium | Agent or event sends mail | agent Weekly Spend Report (action) | 5 | `Call memo.Send(False, "Finance Managers")` | Azure Communication Services Email or Microsoft Graph sendMail from an Azure Function (outbox table) |
| medium | notes.ini / environment settings | agent Export To Excel (action) | 10, 16 | `tmp = Environ("TEMP")` | Azure App Configuration / App Settings |
| medium | Rich text and attachments | form PurchaseOrder | - | `Quote` | Attachments to Azure Blob Storage; rich text converted to sanitised HTML |
| low | Hard-coded Domino server or hierarchical name | form PurchaseOrder (field Budget defaultvalue) | 1 | `@DbLookup("":"NoCache"; "CN=Fin01/O=Acme":"finance/budgets.nsf"; "(ByCentre)"; CostCentre; 3)` | Move to configuration (App Settings / Key Vault references) |

<details><summary>Azure mapping</summary>

| Notes element | Name | Azure target | Note |
|---|---|---|---|
| data | 4,200 documents | Azure SQL Database / Azure Database for PostgreSQL (one table per main form, keyed by UNID) | Idempotent ETL from DXL with reconciliation counts |
| form | PurchaseOrder | React form + REST endpoint (App Service) + table | 7 fields |
| view | Awaiting Approval | SQL view or indexed query + React data grid | SELECT Form = "PurchaseOrder" & Status = "Submitted" |
| agent | Export To Excel | API endpoint behind a button (manual / menu agent) | actionsmenu, lotusscript, 16 lines |
| agent | Weekly Spend Report | Azure Functions timer trigger | scheduled (weekly on CN=Hub01/O=Acme), lotusscript, 6 lines |
| security | ACL: 2 entries, 2 roles | Entra ID groups + app roles; ACL level enforced in the API | [Admin] [Approver] |

</details>

Effort: **181 h (22.6 person-days)**

- Data migration: ETL, validation, reconciliation: 9.7 h
- Form "PurchaseOrder" (7 fields): 11.3 h
- 1 views as queries and grids: 3 h
- Agent "Export To Excel": 7.2 h
- Agent "Weekly Spend Report": 6.5 h
- Security: Entra ID groups, app roles, ACL mapping: 8 h
- Risk remediation (10 findings): 85.5 h
- Testing and user acceptance (20%): 26.2 h
- Contingency (15%): 23.6 h

## Method

- Design is read from DXL exports (forms, fields, views, agents, script libraries, ACL); data counts and dates from <databaseinfo>.
- Usage (active users, criticality) comes from usage.json: the Domino catalog, activity logs or the business owner.
- Retire: no active users, or no data change for over a year with 5 or fewer users, unless the owner marks it critical.
- Rebuild: any critical blocker (Win32 DLL calls, Shell), high complexity, or 3+ high-severity risks.
- Migrate: everything else, onto the standard React + API + SQL template.
- Effort is a planning estimate: base hours per element plus remediation per risk, +20% testing, +15% contingency.
- Waves: an app moves no earlier than the databases it reads from (cross-database lookups).
