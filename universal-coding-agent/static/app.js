'use strict';
const $ = id => document.getElementById(id);
const views = {
  editor: ['Project files', 'Inspect a file or draft a change.'],
  reviews: ['Change reviews', 'Compare the proposed edit with the current file.'],
  activity: ['Activity', 'Inspect decisions, verify applied files, or restore a snapshot.'],
  tasks: ['Tasks', 'Track work for the selected project.']
};
let session, project, opened, review, receipt, busy = false;
let files = [], historyRows = [], tasks = [];

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function run(action) {
  return async () => {
    if (busy) return;
    busy = true;
    $('project').disabled = true;
    try { await action(); }
    catch (error) { notice(error.message, true); }
    finally { busy = false; $('project').disabled = false; }
  };
}
function button(text, action) {
  const node = element('button', text);
  node.onclick = run(action);
  return node;
}
function notice(message, error = false) {
  $('notice').textContent = message;
  $('notice').hidden = !message;
  $('notice').classList.toggle('error', error);
}
function show(view) {
  for (const id of Object.keys(views)) $(id).hidden = id !== view;
  for (const node of document.querySelectorAll('nav button')) {
    node.classList.toggle('active', node.dataset.tab === view);
    if (node.dataset.tab === view) node.setAttribute('aria-current', 'page');
    else node.removeAttribute('aria-current');
  }
  [$('title').textContent, $('subtitle').textContent] = views[view];
}
async function api(route, data = null, params = {}) {
  const url = new URL('/api/' + route, location.origin);
  let options = {};
  if (data === null) {
    if (project !== undefined) url.searchParams.set('project', project);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  } else {
    options = {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Agent-Token': session.token},
      body: JSON.stringify({...data, project})};
  }
  const response = await fetch(url, options);
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Request failed.');
  return result;
}
function dirty() { return opened && $('code').value !== opened.content; }
function leave() { return !dirty() || confirm('Discard your unsubmitted edits?'); }
function editor(file) {
  opened = file;
  $('filename').textContent = file?.path || 'Select a file';
  $('revision').textContent = file ? (file.sha256?.slice(0, 12) || 'New file') : '';
  $('code').value = file?.content || '';
  $('reason').value = '';
  $('code').disabled = $('propose').disabled = !file;
  renderFiles();
}
function renderFiles() {
  const pane = $('files');
  pane.replaceChildren();
  const filter = $('filter').value.toLowerCase();
  for (const name of files.filter(path => path.toLowerCase().includes(filter))) {
    const row = button(name, async () => {
      if (leave()) editor(await api('file', null, {path:name}));
    });
    row.className = 'file' + (name === opened?.path ? ' selected' : '');
    pane.append(row);
  }
  if (!pane.children.length) pane.append(element('p', 'No matching files.'));
}
function entry(title, detail) {
  const row = element('div', undefined, 'entry');
  const label = element('div');
  label.append(element('strong', title), element('small', detail));
  row.append(label);
  return row;
}
function closeReview() {
  review = null;
  $('reviewDetail').hidden = true;
  $('diff').replaceChildren();
}
function closeReceipt() {
  receipt = null;
  $('receipt').hidden = true;
}
async function openReview(item) {
  closeReceipt();
  closeReview();
  review = item;
  $('reviewTitle').textContent = item.path;
  $('approve').disabled = true;
  $('reviewDetail').hidden = false;
  try {
    const {diff} = await api('preview', null, {id:item.id});
    for (const line of diff.replace(/\n$/, '').split('\n')) {
      const kind = line.startsWith('+') ? 'add' : line.startsWith('-') ? 'remove' : '';
      $('diff').append(element('span', line, kind));
    }
    $('approve').disabled = false;
  } catch (error) {
    $('diff').textContent = error.message;
    notice('This proposal can still be rejected.', true);
  }
}
async function verify(item) {
  closeReview();
  show('reviews');
  closeReceipt();
  const result = await api('verify', null, {id:item.id});
  receipt = item;
  $('receiptTitle').textContent = result.matches ? 'Verified on disk' : 'File differs from the approved change';
  $('receiptPath').textContent = result.path;
  $('expected').textContent = result.expected;
  $('actual').textContent = result.actual || 'File missing';
  $('receipt').classList.toggle('error', !result.matches);
  $('receipt').hidden = false;
}
async function decide(approve) {
  const item = review;
  if (!item || !confirm((approve ? 'Apply this exact change to ' : 'Reject this change to ') + item.path + '?')) return;
  await api('decide', {id:item.id, decision:approve ? 'approve' : 'reject'});
  closeReview();
  notice(approve ? 'Change applied.' : 'Proposal rejected. The file was left as it was.');
  await refresh();
  if (approve) {
    await verify(item);
    if (opened?.path === item.path && !dirty()) editor(await api('file', null, {path:item.path}));
  }
}
function renderHistory() {
  const pending = historyRows.filter(item => item.status === 'pending');
  $('pending').textContent = $('reviewCount').textContent = pending.length;
  $('appliedCount').textContent = historyRows.filter(item => item.status === 'applied').length;
  $('reviewList').replaceChildren();
  for (const item of pending) {
    const row = entry(item.reason, item.path);
    row.append(button('Review diff', () => openReview(item)));
    $('reviewList').append(row);
  }
  if (!pending.length) $('reviewList').append(element('p', 'No pending changes.'));
  $('historyList').replaceChildren();
  for (const item of historyRows) {
    const row = entry(item.path, item.reason);
    row.append(element('span', item.status.replaceAll('_', ' '), 'state'));
    if (item.status === 'applied') {
      row.append(button('Verify', () => verify(item)));
      if (item.rollback_available) row.append(button('Roll back', async () => {
        if (!confirm('Restore the previous version of ' + item.path + '?')) return;
        await api('rollback', {id:item.id});
        closeReceipt();
        if (opened?.path === item.path && !dirty()) editor(null);
        notice('Previous version restored.');
        await refresh();
      }));
    }
    $('historyList').append(row);
  }
  if (!historyRows.length) $('historyList').append(element('p', 'No recorded changes.'));
  if (review && !pending.some(item => item.id === review.id)) closeReview();
}
function renderTasks() {
  $('taskList').replaceChildren();
  $('taskCount').textContent = tasks.filter(task => task.status !== 'done').length;
  for (const task of tasks) {
    const row = entry(task.title, new Date(task.created * 1000).toLocaleDateString());
    const select = element('select');
    select.setAttribute('aria-label', 'Status for ' + task.title);
    for (const [key, label] of Object.entries({todo:'To do', doing:'In progress', done:'Done'})) {
      const option = element('option', label);
      option.value = key;
      select.append(option);
    }
    select.value = task.status;
    select.onchange = run(async () => { await api('task', {id:task.id, status:select.value}); await refresh(); });
    row.append(select);
    $('taskList').append(row);
  }
  if (!tasks.length) $('taskList').append(element('p', 'No tasks in this workspace.'));
}
async function refresh() {
  const [listing, history, queue] = await Promise.all([api('files'), api('history'), api('tasks')]);
  files = listing.files;
  historyRows = history;
  tasks = queue;
  $('fileCount').textContent = files.length + (listing.truncated ? '+' : '');
  renderFiles(); renderHistory(); renderTasks();
}
async function switchProject(id) {
  project = id;
  $('project').value = id;
  $('path').textContent = session.projects.find(p => p.id === id).path;
  $('filter').value = '';
  files = [];
  editor(null); closeReceipt(); closeReview(); notice(''); show('editor');
  await refresh();
  const first = historyRows.find(item => item.status === 'pending' && files.includes(item.path));
  if (first) editor(await api('file', null, {path:first.path}));
}
for (const tab of document.querySelectorAll('nav button')) tab.onclick = () => show(tab.dataset.tab);
$('reviewStat').onclick = () => show('reviews');
$('filter').oninput = renderFiles;
$('refresh').onclick = run(async () => {
  await refresh();
  if (receipt) await verify(receipt);
  if (opened?.sha256 && !dirty()) editor(await api('file', null, {path:opened.path}));
});
$('project').onchange = run(async () => {
  if (leave()) await switchProject($('project').value);
  else $('project').value = project;
});
$('newFile').onclick = run(() => {
  if (!leave()) return;
  const path = prompt('Enter a workspace-relative file path.');
  if (path) editor({path, content:'', sha256:null});
});
$('propose').onclick = run(async () => {
  const item = await api('propose', {path:opened.path, content:$('code').value,
    reason:$('reason').value, expected_sha256:opened.sha256});
  editor(null);
  await refresh();
  show('reviews');
  await openReview(historyRows.find(row => row.id === item.id));
  notice('Proposal ready for review.');
});
$('approve').onclick = run(() => decide(true));
$('reject').onclick = run(() => decide(false));
$('recheck').onclick = run(() => verify(receipt));
$('viewFile').onclick = run(async () => {
  if (!leave()) return;
  editor(await api('file', null, {path:receipt.path}));
  show('editor');
});
$('addTask').onclick = run(async () => {
  await api('task', {title:$('taskTitle').value});
  $('taskTitle').value = '';
  await refresh();
});
window.addEventListener('beforeunload', event => {
  if (dirty()) { event.preventDefault(); event.returnValue = ''; }
});
run(async () => {
  session = await api('session');
  for (const item of session.projects) {
    const option = element('option', item.name);
    option.value = item.id;
    $('project').append(option);
  }
  await switchProject(session.projects[0].id);
})();
