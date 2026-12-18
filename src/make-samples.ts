// Writes a sample Notes portfolio (DXL design exports + usage.json) into samples/.
// The apps are invented but built from typical Domino patterns, so every rule has something to find.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2] || 'samples';
const x = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const a = (s: string) => x(s).replace(/'/g, '&apos;');

type Fld = [name: string, type: string, kind?: string, defaultFormula?: string];

const field = ([name, type, kind = 'editable', def]: Fld) =>
  `<par><field type='${type}' kind='${kind}' name='${a(name)}'${def ? `><code event='defaultvalue'><formula>${x(def)}</formula></code></field>` : '/>'}</par>`;

const code = (event: string, lang: 'lotusscript' | 'formula', body: string) => `<code event='${event}'><${lang}>${x(body.trim())}</${lang}></code>`;

function form(name: string, fields: Fld[], events = '', kind: 'form' | 'subform' = 'form') {
  return `<${kind} name='${a(name)}'>${events}<body><richtext>${fields.map(field).join('')}</richtext></body></${kind}>`;
}

function view(name: string, selection: string, cols: string[], opts: { folder?: boolean; responses?: boolean } = {}) {
  const tag = opts.folder ? 'folder' : 'view';
  return `<${tag} name='${a(name)}'${opts.responses ? " showresponsehierarchy='true'" : ''}>${code('selection', 'formula', selection)}${cols.map((c) => `<column itemname='${a(c)}'/>`).join('')}</${tag}>`;
}

function agent(name: string, trigger: string, lang: 'lotusscript' | 'formula', body: string, schedule?: string) {
  const sched = schedule ? `<schedule type='${schedule}' runlocation='specific' runserver='CN=Hub01/O=Acme'/>` : '';
  return `<agent name='${a(name)}'><trigger type='${trigger}'>${sched}</trigger><documentset type='all'/>${code('action', lang, body)}</agent>`;
}

const library = (name: string, body: string) => `<scriptlibrary name='${a(name)}'>${code('library', 'lotusscript', body)}</scriptlibrary>`;

function acl(roles: string[], entries: [name: string, level: string, type?: string, roles?: string[]][]) {
  return `<acl>${roles.map((r) => `<role>${x(r)}</role>`).join('')}${entries.map(([n, l, t, rs]) =>
    `<aclentry name='${a(n)}'${n === '-Default-' ? " default='true'" : ''} level='${l}'${t ? ` type='${t}'` : ''}${rs?.length ? `>${rs.map((r) => `<role>${x(r)}</role>`).join('')}</aclentry>` : '/>'}`).join('')}</acl>`;
}

function database(o: { title: string; path: string; replica: string; docs: number; dataMod: string; designMod: string; acl: string; body: string[] }) {
  return `<?xml version='1.0' encoding='utf-8'?>
<!DOCTYPE database>
<database xmlns='http://www.lotus.com/dxl' version='9.0' title='${a(o.title)}' path='${a(o.path)}' replicaid='${o.replica}'>
<databaseinfo dbid='${o.replica}' numberofdocuments='${o.docs}'><datamodified><datetime>${o.dataMod}</datetime></datamodified><designmodified><datetime>${o.designMod}</datetime></designmodified></databaseinfo>
${o.acl}
${o.body.join('\n')}
</database>
`;
}

const stdAcl = (group: string, roles: string[] = ['[Admin]']) => acl(roles, [
  ['-Default-', 'noaccess'], ['Anonymous', 'noaccess'],
  ['LocalDomainServers', 'manager', 'servergroup'],
  [`${group} Admins`, 'manager', 'persongroup', ['[Admin]']],
  [`${group} Users`, 'author', 'persongroup'],
]);

const apps: Record<string, string> = {};

apps['coms.dxl'] = database({
  title: 'Complaint and Operations Management (COMS)', path: 'apps/coms.nsf', replica: '4825871A0031C2E1', docs: 18400,
  dataMod: '20261216T183000,00+05', designMod: '20250904T101500,00+05',
  acl: acl(['[Admin]', '[Approver]', '[Registry]'], [
    ['-Default-', 'noaccess'], ['Anonymous', 'noaccess'], ['LocalDomainServers', 'manager', 'servergroup'],
    ['COMS Admins', 'manager', 'persongroup', ['[Admin]']], ['COMS Registry', 'editor', 'persongroup', ['[Registry]']],
    ['COMS Approvers', 'author', 'persongroup', ['[Approver]']], ['All Staff', 'author', 'persongroup'],
  ]),
  body: [
    form('Request', [
      ['Subject', 'text'], ['Body', 'richtext'], ['Category', 'keyword'], ['Status', 'keyword', 'editable', '"Open"'],
      ['DueDate', 'datetime', 'editable', '@Adjust(@Today; 0; 0; 7; 0; 0; 0)'], ['Requester', 'names', 'computedwhencomposed', '@UserName'],
      ['Assignee', 'names'], ['Department', 'text', 'computed', '@DbLookup("":"NoCache"; "":"apps/hr-directory.nsf"; "(ByName)"; @UserName; "Department")'],
      ['DocReaders', 'readers', 'computed', 'Requester : Assignee : "[Registry]"'], ['DocAuthors', 'authors', 'computed', 'Requester : Assignee'],
    ], code('querysave', 'lotusscript', `
Sub Querysave(Source As NotesUIDocument, Continue As Variant)
  If Source.FieldGetText("Subject") = "" Then
    Messagebox "Subject is required", 16, "COMS"
    Continue = False
  End If
End Sub`)),
    form('Response', [['Comment', 'richtext'], ['CommentBy', 'names', 'computedwhencomposed', '@UserName']]),
    form('AuditInfo', [['LastEditor', 'names', 'computed', '@UserName'], ['LastEdited', 'datetime', 'computed', '@Now']], '', 'subform'),
    view('By Status', 'SELECT Form = "Request"', ['Status', 'Subject', 'DueDate', 'Assignee']),
    view('Overdue', 'SELECT Form = "Request" & Status != "Closed" & DueDate < @Today', ['DueDate', 'Subject', 'Assignee']),
    view('By Category', 'SELECT Form = "Request" | @IsResponseDoc', ['Category', 'Subject'], { responses: true }),
    view('My Favourites', 'SELECT @False', ['Subject'], { folder: true }),
    agent('Escalate Overdue', 'scheduled', 'lotusscript', `
Sub Initialize
  Dim s As New NotesSession
  Dim db As NotesDatabase
  Set db = s.CurrentDatabase
  Dim vw As NotesView
  Set vw = db.GetView("Overdue")
  Dim doc As NotesDocument
  Set doc = vw.GetFirstDocument
  While Not doc Is Nothing
    Dim memo As NotesDocument
    Set memo = db.CreateDocument
    memo.Form = "Memo"
    memo.SendTo = doc.Assignee
    memo.Subject = "Overdue: " & doc.Subject(0)
    Call memo.AppendItemValue("Principal", "CN=COMS Robot/O=Acme")
    Call memo.Send(False)
    doc.Escalated = "Yes"
    Call doc.Save(True, False)
    Set doc = vw.GetNextDocument(doc)
  Wend
End Sub`, 'daily'),
    agent('Archive Closed', 'scheduled', 'lotusscript', `
Sub Initialize
  Dim s As New NotesSession
  Dim arch As New NotesDatabase("CN=Hub01/O=Acme", "apps/coms-archive.nsf")
  Dim col As NotesDocumentCollection
  Set col = s.CurrentDatabase.Search({Form = "Request" & Status = "Closed"}, Nothing, 0)
  ' copy every closed request and its responses
  Dim doc As NotesDocument
  Set doc = col.GetFirstDocument
  While Not doc Is Nothing
    Call doc.CopyToDatabase(arch)
    Dim kids As NotesDocumentCollection
    Set kids = doc.Responses
    Set doc = col.GetNextDocument(doc)
  Wend
End Sub`, 'weekly'),
    agent('Assign To Me', 'actionsmenu', 'lotusscript', `
Sub Initialize
  Dim ws As New NotesUIWorkspace
  Dim uidoc As NotesUIDocument
  Set uidoc = ws.CurrentDocument
  Call uidoc.FieldSetText("Assignee", ws.CurrentDatabase.Database.Parent.UserName)
  Call uidoc.Save
End Sub`),
    agent('Process Incoming Mail', 'newmail', 'formula', `FIELD Form := "Request"; FIELD Status := "Open"; SELECT @All`),
    library('CommonLib', `
Function LookupManager(userName As String) As String
  Dim s As New NotesSession
  Dim nab As NotesDatabase
  Set nab = s.GetDatabase("", "names.nsf")
  Dim v As NotesView
  Set v = nab.GetView("($Users)")
  Dim p As NotesDocument
  Set p = v.GetDocumentByKey(userName, True)
  If Not p Is Nothing Then LookupManager = p.Manager(0)
End Function

Function BusinessDays(d1 As Variant, d2 As Variant) As Integer
  Dim r As Variant
  r = Evaluate({@BusinessDays(} & Cstr(d1) & {; } & Cstr(d2) & {)})
  BusinessDays = r(0)
End Function

Sub AddLink(rt As NotesRichTextItem, doc As NotesDocument)
  Call rt.AppendDocLink(doc, "Open request")
End Sub`),
  ],
});

apps['hr-leave.dxl'] = database({
  title: 'HR Leave Requests', path: 'apps/hr-leave.nsf', replica: '48258A2B0040D3F2', docs: 9800,
  dataMod: '20261217T091000,00+05', designMod: '20240612T120000,00+05',
  acl: stdAcl('HR', ['[Admin]', '[HRManager]']),
  body: [
    form('LeaveRequest', [
      ['Employee', 'names', 'computedwhencomposed', '@UserName'],
      ['Manager', 'names', 'computedwhencomposed', '@DbLookup("":"NoCache"; "":"apps/hr-directory.nsf"; "(ByName)"; @UserName; "Manager")'],
      ['LeaveType', 'keyword'], ['FromDate', 'datetime'], ['ToDate', 'datetime'], ['Days', 'number', 'computed', '@BusinessDays(FromDate; ToDate)'],
      ['Reason', 'text'], ['Status', 'keyword', 'editable', '"Draft"'], ['Approvers', 'authors', 'computed', 'Employee : Manager : "[HRManager]"'],
    ], code('queryopen', 'lotusscript', `
Sub Queryopen(Source As NotesUIDocument, Mode As Integer, Isnewdoc As Variant, Continue As Variant)
  If Isnewdoc Then
    Dim ws As New NotesUIWorkspace
    Dim choice As Variant
    choice = ws.Prompt(PROMPT_OKCANCELLIST, "Leave type", "Choose the leave type", "Casual", Split("Casual,Sick,Earned", ","))
    If Isempty(choice) Then Continue = False
  End If
End Sub`) + code('click', 'formula', '@If(Days > 15; @Prompt([Ok]; "Long leave"; "HR approval is also needed"); ""); @Command([FileSave]); @Command([FileCloseWindow])')),
    view('Pending Approval', 'SELECT Form = "LeaveRequest" & Status = "Submitted"', ['Employee', 'FromDate', 'Days']),
    view('By Employee', 'SELECT Form = "LeaveRequest"', ['Employee', 'FromDate', 'Status']),
    agent('Notify Manager', 'docupdate', 'lotusscript', `
Sub Initialize
  Dim s As New NotesSession
  Dim doc As NotesDocument
  Set doc = s.DocumentContext
  If doc.Status(0) = "Submitted" Then
    Call doc.Send(False, doc.Manager)
  End If
End Sub`),
    agent('Yearly Balance Reset', 'scheduled', 'formula', `SELECT Form = "Balance"; FIELD Used := 0; @MailSend("HR Team"; ""; ""; "Balances reset"; ""; "")`, 'yearly'),
  ],
});

apps['purchase.dxl'] = database({
  title: 'Purchase Approvals', path: 'apps/purchase.nsf', replica: '4825812C00512AF3', docs: 4200,
  dataMod: '20261215T143000,00+05', designMod: '20220318T094500,00+05',
  acl: stdAcl('Finance', ['[Admin]', '[Approver]']),
  body: [
    form('PurchaseOrder', [
      ['Vendor', 'text'], ['Amount', 'number'], ['CostCentre', 'keyword'],
      ['Budget', 'number', 'computed', '@DbLookup("":"NoCache"; "CN=Fin01/O=Acme":"finance/budgets.nsf"; "(ByCentre)"; CostCentre; 3)'],
      ['Quote', 'richtext'], ['Status', 'keyword'], ['ApproverList', 'authors', 'computed', '"[Approver]"'],
    ]),
    view('Awaiting Approval', 'SELECT Form = "PurchaseOrder" & Status = "Submitted"', ['Vendor', 'Amount']),
    agent('Export To Excel', 'actionsmenu', 'lotusscript', `
Declare Function GetUserNameA Lib "advapi32.dll" (Byval buf As String, size As Long) As Long

Sub Initialize
  Dim xl As Variant
  Set xl = CreateObject("Excel.Application")
  xl.Workbooks.Add
  Dim user As String * 64
  Call GetUserNameA(user, 64)
  Dim tmp As String
  tmp = Environ("TEMP")
  Open "C:\\Exports\\po.csv" For Output As #1
  Print #1, "Vendor,Amount"
  Close #1
  Call Shell("cmd /c copy C:\\Exports\\po.csv \\\\fileserver\\finance\\", 0)
  Dim dir As String
  dir = GetEnvironmentString("ExportDir", True)
End Sub`),
    agent('Weekly Spend Report', 'scheduled', 'lotusscript', `
Sub Initialize
  Dim s As New NotesSession
  Dim memo As New NotesDocument(s.CurrentDatabase)
  memo.Subject = "Weekly spend"
  Call memo.Send(False, "Finance Managers")
End Sub`, 'weekly'),
  ],
});

apps['hr-directory.dxl'] = database({
  title: 'Employee Directory', path: 'apps/hr-directory.nsf', replica: '4825700A0012BCD4', docs: 2900,
  dataMod: '20261217T020000,00+05', designMod: '20230115T100000,00+05',
  acl: stdAcl('HR'),
  body: [
    form('Person', [['FullName', 'names'], ['Department', 'keyword'], ['Phone', 'text'], ['Email', 'text'], ['Manager', 'names'], ['Photo', 'richtextlite']]),
    view('(ByName)', 'SELECT Form = "Person"', ['FullName', 'Department', 'Manager']),
    view('By Department', 'SELECT Form = "Person"', ['Department', 'FullName', 'Phone']),
    agent('Nightly Directory Sync', 'scheduled', 'lotusscript', `
Sub Initialize
  Dim s As New NotesSession
  Dim nab As NotesDatabase
  Set nab = s.GetDatabase("CN=Hub01/O=Acme", "names.nsf")
  ' refresh phone and manager from the Domino Directory
  Dim v As NotesView
  Set v = nab.GetView("($Users)")
End Sub`, 'daily'),
  ],
});

apps['doclib.dxl'] = database({
  title: 'Policy Document Library', path: 'apps/doclib.nsf', replica: '48256F1D0023ACE5', docs: 1150,
  dataMod: '20261128T110000,00+05', designMod: '20210707T090000,00+05',
  acl: stdAcl('Policy'),
  body: [
    form('Document', [['Title', 'text'], ['Category', 'keyword'], ['Body', 'richtext'], ['Owner', 'names'], ['ReviewDate', 'datetime']]),
    form('Comment', [['Comment', 'richtext'], ['CommentBy', 'names', 'computedwhencomposed', '@UserName']]),
    view('By Category', 'SELECT Form = "Document" | @AllDescendants', ['Category', 'Title', 'ReviewDate'], { responses: true }),
    view('Due For Review', 'SELECT Form = "Document" & ReviewDate < @Adjust(@Today; 0; 1; 0; 0; 0; 0)', ['ReviewDate', 'Title', 'Owner']),
  ],
});

apps['discussion.dxl'] = database({
  title: 'IT Team Discussion', path: 'apps/it-discussion.nsf', replica: '48256A0B00119DE6', docs: 3600,
  dataMod: '20230522T163000,00+05', designMod: '20190301T090000,00+05',
  acl: acl(['[Moderator]'], [['-Default-', 'author'], ['Anonymous', 'reader'], ['LocalDomainServers', 'manager', 'servergroup']]),
  body: [
    form('MainTopic', [['Subject', 'text'], ['Body', 'richtext'], ['From', 'names', 'computedwhencomposed', '@UserName']]),
    form('Response', [['Subject', 'text'], ['Body', 'richtext']]),
    view('All Documents', 'SELECT @All', ['Subject', 'From'], { responses: true }),
  ],
});

apps['project-tracker.dxl'] = database({
  title: 'Project Tracker 2019', path: 'apps/projtrack2019.nsf', replica: '48256C3E0044EFA7', docs: 760,
  dataMod: '20210218T120000,00+05', designMod: '20190110T100000,00+05',
  acl: stdAcl('PMO'),
  body: [
    form('Project', [['Name', 'text'], ['PM', 'names'], ['Start', 'datetime'], ['End', 'datetime'], ['Status', 'keyword']]),
    view('By PM', 'SELECT Form = "Project"', ['PM', 'Name', 'Status']),
    agent('Weekly Status Mail', 'scheduled', 'formula', `SELECT Form = "Project" & Status = "Late"; @MailSend(PM; ""; ""; "Project late: " + Name; ""; "")`, 'weekly'),
  ],
});

const usage = {
  'coms.nsf': { activeUsers90d: 210, businessOwner: 'Registry', criticality: 'high' },
  'hr-leave.nsf': { activeUsers90d: 640, businessOwner: 'HR', criticality: 'high' },
  'purchase.nsf': { activeUsers90d: 85, businessOwner: 'Finance', criticality: 'high' },
  'hr-directory.nsf': { activeUsers90d: 900, businessOwner: 'HR', criticality: 'medium' },
  'doclib.nsf': { activeUsers90d: 300, businessOwner: 'Compliance', criticality: 'medium' },
  'it-discussion.nsf': { activeUsers90d: 0, businessOwner: 'IT', criticality: 'low' },
  'projtrack2019.nsf': { activeUsers90d: 3, businessOwner: 'PMO', criticality: 'low' },
};

mkdirSync(out, { recursive: true });
for (const [file, xml] of Object.entries(apps)) writeFileSync(join(out, file), xml);
writeFileSync(join(out, 'usage.json'), JSON.stringify(usage, null, 2) + '\n');
console.log(`Wrote ${Object.keys(apps).length} DXL exports and usage.json to ${out}/`);
