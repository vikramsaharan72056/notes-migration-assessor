// The upload page. The report is shown in a sandboxed iframe (no scripts), and every value
// in it is already HTML-escaped by report.ts.
export function indexPage(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Notes Migration Assessor</title>
<style>
body{font:14px/1.5 system-ui,Segoe UI,sans-serif;color:#101828;margin:0;background:#f9fafb}
main{max-width:1180px;margin:0 auto;padding:24px}
h1{font-size:24px;margin:0 0 4px}.muted{color:#667085}
.card{background:#fff;border:1px solid #eaecf0;border-radius:10px;padding:16px 20px;margin:16px 0}
.row{display:flex;gap:12px;flex-wrap:wrap;align-items:center}
button,.btn{font:inherit;border:1px solid #d0d5dd;background:#fff;border-radius:8px;padding:8px 14px;cursor:pointer;color:#101828;text-decoration:none}
button.primary{background:#175cd3;border-color:#175cd3;color:#fff}button:disabled{opacity:.5;cursor:default}
#error{color:#b42318;white-space:pre-wrap}
iframe{width:100%;height:80vh;border:1px solid #eaecf0;border-radius:10px;background:#fff}
code{font:12px Consolas,monospace;background:#f2f4f7;padding:1px 4px;border-radius:4px}
</style></head><body><main>
<h1>Notes Migration Assessor</h1>
<p class="muted">Assess a portfolio of Lotus Notes / Domino applications for Azure: inventory, migration risks with line numbers,
Azure mapping, retire / migrate / rebuild, effort and migration waves.</p>

<div class="card">
  <div class="row">
    <a class="btn" href="sample" target="report">Open the sample portfolio (7 applications)</a>
    <span class="muted">or assess your own exports:</span>
  </div>
  <p class="muted">Select one or more DXL design exports (<code>.dxl</code>), and optionally a <code>usage.json</code>
  with active users and criticality per database. Up to 50 files, 25 MB. Files are processed in memory and not stored.</p>
  <div class="row">
    <input id="files" type="file" multiple accept=".dxl,.xml,.json">
    <button id="go" class="primary" disabled>Assess</button>
    <button id="md" hidden>Download Markdown</button>
    <button id="json" hidden>Download JSON</button>
    <span id="status" class="muted"></span>
  </div>
  <p id="error"></p>
</div>
<iframe id="out" name="report" sandbox title="Assessment report"></iframe>
</main>
<script>
const $ = (id) => document.getElementById(id);
let last = null;
$('files').addEventListener('change', () => { $('go').disabled = !$('files').files.length; });
$('go').addEventListener('click', async () => {
  $('error').textContent = ''; $('status').textContent = 'Assessing...'; $('go').disabled = true;
  try {
    const files = await Promise.all([...$('files').files].map(async (f) => ({ name: f.name, content: await f.text() })));
    const res = await fetch('api/assess', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ files }) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || res.statusText);
    last = body;
    $('out').srcdoc = body.html;
    const t = body.totals;
    $('status').textContent = t.apps + ' applications: ' + t.retire + ' retire, ' + t.migrate + ' migrate, ' + t.rebuild + ' rebuild, ' + t.personDays + ' person-days';
    $('md').hidden = $('json').hidden = false;
  } catch (e) {
    $('error').textContent = e.message; $('status').textContent = '';
  } finally { $('go').disabled = !$('files').files.length; }
});
const download = (name, text, type) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('md').addEventListener('click', () => last && download('assessment.md', last.markdown, 'text/markdown'));
$('json').addEventListener('click', () => last && download('assessment.json', last.json, 'application/json'));
</script></body></html>`;
}
