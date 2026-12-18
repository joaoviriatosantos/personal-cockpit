'use strict';

const TOKEN_KEY = 'personal-cockpit:github-token';
const $ = (id) => document.getElementById(id);
const dialog = $('dialog');
let query = '';
let showCompleted = false;
let selectedTypes = [];
let typeOptionsKey = '';
let storageWarning = '';
let uiError = '';
let drag = null;
let savedTimer = null;

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'list') node.setAttribute(key, value);
    else if (key in node && !key.startsWith('aria')) node[key] = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) {
    if (child !== null && child !== undefined && child !== false) node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

const store = new GitHubStore({ onChange: render });
const ready = () => store.state.status === 'ready';
const currentPlan = () => store.state.plan;

function report(error) {
  uiError = error.message;
  render();
}

function commit(next) {
  uiError = '';
  store.save(next).catch(report);
}

function field(label, input, help = '') {
  return h('label', { class: 'field' }, label, input, help && h('small', {}, help));
}

function select(name, options, value) {
  return h('select', { name }, options.map((option) => h('option', {
    value: option.value, selected: option.value === value,
  }, option.label)));
}

function formFrame(title) {
  const error = h('p', { class: 'form-error', role: 'alert' });
  const form = h('form', { class: 'form' }, h('h2', { id: 'dialog-title' }, title));
  dialog.setAttribute('aria-labelledby', 'dialog-title');
  return { form, error };
}

function formActions(form, onDelete = null, saveLabel = 'Save') {
  return h('div', { class: 'form-actions' },
    onDelete && h('button', { type: 'button', class: 'danger', onClick: onDelete }, 'Delete'),
    h('span', { class: 'spacer' }),
    h('button', { type: 'button', onClick: () => dialog.close() }, 'Cancel'),
    h('button', { type: 'submit', class: 'primary' }, saveLabel));
}

function showForm(form) {
  dialog.replaceChildren(form);
  if (!dialog.open) dialog.showModal();
}

function connectionForm() {
  const { form, error } = formFrame(store.state.login ? 'GitHub connection' : 'Connect GitHub');
  const token = h('input', { name: 'token', type: 'password', required: true, autocomplete: 'off', spellcheck: false, placeholder: 'github_pat_...' });
  const remember = h('input', { name: 'remember', type: 'checkbox', checked: true });
  form.append(
    h('p', { class: 'form-text' }, store.state.login ? `Connected account: @${store.state.login}. ` : '',
      'Tasks are committed to this public repository. Anyone can read them. Do not include confidential information.'),
    h('p', { class: 'form-text' }, 'Use a fine-grained personal access token with Contents: Read and write for personal-cockpit.'),
    h('a', { href: 'https://github.com/joaoviriatosantos/personal-cockpit#connect-github', target: '_blank', rel: 'noopener noreferrer' }, 'How to create your token'),
    field('GitHub token', token),
    h('label', { class: 'remember' }, remember, 'Remember token on this device'),
    h('p', { class: 'form-text' }, 'Only the token is stored in your browser, unencrypted. Leave this unchecked on a shared device. Task data is never saved in browser storage.'),
    error,
    h('div', { class: 'form-actions' },
      store.token && h('button', { type: 'button', class: 'danger', onClick: disconnect }, 'Disconnect'),
      h('span', { class: 'spacer' }),
      h('button', { type: 'button', onClick: () => dialog.close() }, 'Cancel'),
      h('button', { type: 'submit', class: 'primary' }, store.state.login ? 'Reconnect' : 'Connect')),
  );
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (store.pending && !confirm('An unsaved change will be discarded when reconnecting. Continue?')) return;
    const value = token.value.trim();
    const shouldRemember = remember.checked;
    try { localStorage.removeItem(TOKEN_KEY); } catch {
      storageWarning = 'Browser token storage is unavailable. This connection lasts only until the page closes.';
    }
    form.querySelectorAll('button, input').forEach((node) => { node.disabled = true; });
    error.textContent = '';
    uiError = '';
    await store.connect(value);
    if (store.state.login) {
      try {
        if (shouldRemember) localStorage.setItem(TOKEN_KEY, value);
        else localStorage.removeItem(TOKEN_KEY);
      } catch { storageWarning = 'Browser token storage is unavailable. This connection lasts only until the page closes.'; }
    }
    token.value = '';
    form.querySelectorAll('button, input').forEach((node) => { node.disabled = false; });
    if (ready() || store.pending) dialog.close();
    else error.textContent = store.state.message;
    render();
  });
  showForm(form);
}

function disconnect() {
  if (store.pending && !confirm('Your unsaved change exists only in memory and will be discarded. Disconnect?')) return;
  try { localStorage.removeItem(TOKEN_KEY); } catch {
    storageWarning = 'Could not remove the remembered token. Clear this site\'s browser storage before leaving a shared device.';
  }
  store.disconnect();
  uiError = '';
  if (dialog.open) dialog.close();
  render();
}

function sectionForm(section = null) {
  if (!ready()) return;
  const plan = currentPlan();
  const { form, error } = formFrame(section ? 'Edit section' : 'New section');
  const name = h('input', { name: 'name', required: true, maxLength: 100, value: section?.name || '' });
  const others = plan.sections.filter((s) => s.id !== section?.id);
  const index = section ? plan.sections.findIndex((s) => s.id === section.id) : -1;
  const next = index === -1 ? '' : plan.sections[index + 1]?.id || '';
  const position = select('position', [...others.map((s) => ({ value: s.id, label: `Before ${s.name}` })), { value: '', label: 'At the end' }], next);
  form.append(field('Section name', name), field('Position', position), error, formActions(form, section && (() => {
    const count = plan.tasks.filter((t) => t.sectionId === section.id).length;
    if (!confirm(`Delete "${section.name}"${count ? ` and its ${count} task${count === 1 ? '' : 's'}` : ''}? This cannot be undone in the app.`)) return;
    dialog.close();
    commit({ ...plan, sections: plan.sections.filter((s) => s.id !== section.id), tasks: plan.tasks.filter((t) => t.sectionId !== section.id) });
  })));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!name.value.trim()) { error.textContent = 'Enter a section name.'; return; }
    const updated = { ...section, id: section?.id || crypto.randomUUID(), name: name.value.trim() };
    const sections = section ? plan.sections.map((s) => s.id === section.id ? updated : s) : [...plan.sections, updated];
    try {
      const nextPlan = moveSection({ ...plan, sections }, updated.id, position.value || null);
      serializePlan(nextPlan);
      dialog.close();
      commit(nextPlan);
    } catch (err) { error.textContent = err.message; }
  });
  showForm(form);
}

function taskForm(task = null, initialSection = null) {
  if (!ready() || !currentPlan().sections.length) return;
  const plan = currentPlan();
  const { form, error } = formFrame(task ? 'Edit task' : 'New task');
  const title = h('input', { name: 'title', required: true, autofocus: true, maxLength: 300, value: task?.title || '' });
  const types = plan.types.map((type) => ({
    value: task?.emoji && emojiKey(task.emoji) === emojiKey(type.emoji) ? task.emoji : type.emoji,
    label: `${type.emoji} ${type.description}`,
  }));
  const emoji = select('emoji', [{ value: '', label: 'None' }, ...types], task?.emoji || '');
  const selectedProducts = [...(task?.products || [])];
  const productSummary = h('summary');
  const productOptions = h('div', { class: 'product-options' });
  const newProduct = h('input', { name: 'new-product', maxLength: 100, placeholder: 'New product', autocomplete: 'off', 'aria-label': 'New product name' });
  const isSelected = (value) => selectedProducts.some((p) => p.toLowerCase() === value.toLowerCase());
  const renderProducts = () => {
    productSummary.textContent = selectedProducts.length ? selectedProducts.join(', ') : 'None';
    productSummary.title = productSummary.textContent;
    productSummary.setAttribute('aria-label', `Products: ${productSummary.textContent}`);
    const choices = normalizeProducts([...productSuggestions(plan), ...selectedProducts]);
    productOptions.replaceChildren(...choices.map((value) => h('label', { class: 'type-option' },
      h('input', { type: 'checkbox', value, checked: isSelected(value), onChange: (event) => {
        const index = selectedProducts.findIndex((p) => p.toLowerCase() === value.toLowerCase());
        if (event.target.checked && index === -1) selectedProducts.push(value);
        if (!event.target.checked && index !== -1) selectedProducts.splice(index, 1);
        renderProducts();
      } }), value)));
  };
  const addProduct = () => {
    const value = newProduct.value.trim();
    if (!value) return;
    if (!isSelected(value)) selectedProducts.push(value);
    newProduct.value = '';
    renderProducts();
    newProduct.focus();
  };
  newProduct.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); addProduct(); }
  });
  const productPicker = h('details', { class: 'type-filter product-picker' }, productSummary,
    h('div', { class: 'type-menu' }, productOptions,
      h('div', { class: 'product-add' }, newProduct, h('button', { type: 'button', onClick: addProduct }, 'Add'))));
  productPicker.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && productPicker.open) {
      event.preventDefault();
      event.stopPropagation();
      productPicker.open = false;
      productSummary.focus();
    }
  });
  form.addEventListener('click', (event) => { if (!productPicker.contains(event.target)) productPicker.open = false; });
  renderProducts();
  const section = select('section', plan.sections.map((s) => ({ value: s.id, label: s.name })), task?.sectionId || initialSection || plan.sections[0].id);
  const priority = select('priority', LEVELS.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) })), task?.priority || 'medium');
  const effort = select('effort', LEVELS.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) })), task?.effort || 'medium');
  const sla = h('input', { name: 'sla', type: 'date', min: '1000-01-01', max: '9999-12-31', value: task?.sla || '' });
  const notes = h('textarea', { name: 'notes', maxLength: 20000, value: task?.notes || '' });
  const done = h('input', { name: 'done', type: 'checkbox', checked: task?.done || false });
  const links = h('div', { class: 'links-editor' });
  const linkValues = new WeakMap();
  const addLink = (link = {}) => {
    if (links.children.length >= 30) { error.textContent = 'A task can have up to 30 context links.'; return; }
    const row = h('div', { class: 'link-row' });
    linkValues.set(row, link);
    row.append(field('Link title (optional)', h('input', { name: 'link-title', maxLength: 200, value: link.title || '', placeholder: 'Design notes' })),
      field('URL', h('input', { name: 'link-url', type: 'url', required: true, maxLength: 4000, value: link.url || '', placeholder: 'https://...' })),
      h('button', { type: 'button', class: 'ghost icon-button', 'aria-label': 'Remove link', onClick: () => row.remove() }, 'Remove'));
    links.append(row);
  };
  (task?.links || []).forEach(addLink);
  const typeField = field('Type', emoji);
  typeField.classList.add('task-type-field');
  form.append(h('div', { class: 'field-row task-title-row' }, typeField, field('Title', title)),
    h('p', { class: 'form-text' }, 'Edit the saved type list with Types in the toolbar.'),
    h('div', { class: 'field-row' }, field('Section', section), field('SLA / due date', sla)),
    h('div', { class: 'field-row' }, h('div', { class: 'field' }, 'Products', productPicker),
      field('Priority', priority), field('Effort', effort)),
    field('Description / notes', notes),
    h('p', { class: 'links-label' }, 'Context links'), links,
    h('button', { type: 'button', class: 'ghost', onClick: () => addLink() }, '+ Add link'),
    h('label', { class: 'remember' }, done, 'Completed'), error,
    formActions(form, task && (() => {
      if (!confirm(`Delete "${task.title}"? This cannot be undone in the app.`)) return;
      dialog.close();
      commit({ ...plan, tasks: plan.tasks.filter((t) => t.id !== task.id) });
    })));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (newProduct.value.trim()) addProduct();
    const updated = {
      ...task, id: task?.id || crypto.randomUUID(), title: title.value.trim(),
      products: [...selectedProducts],
      emoji: emoji.value, createdAt: task?.createdAt ?? Date.now(),
      sectionId: section.value, priority: priority.value, effort: effort.value, sla: sla.value, notes: notes.value,
      done: done.checked,
      links: [...links.children].map((row) => ({
        ...linkValues.get(row), title: row.querySelector('[name="link-title"]').value.trim(),
        url: row.querySelector('[name="link-url"]').value.trim(),
      })),
    };
    let nextPlan = { ...plan, tasks: task ? plan.tasks.map((t) => t.id === task.id ? updated : t) : [...plan.tasks, updated] };
    try {
      serializePlan(nextPlan);
      dialog.close();
      commit(nextPlan);
    } catch (err) { error.textContent = err.message; }
  });
  showForm(form);
}

function clearDrop() {
  document.querySelectorAll('.drop-before, .drop-target').forEach((node) => node.classList.remove('drop-before', 'drop-target'));
}

function typesForm(type = undefined) {
  if (!ready()) return;
  const plan = currentPlan();
  const { form, error } = formFrame(type === undefined ? 'Types' : type ? 'Edit type' : 'New type');
  if (type === undefined) {
    for (const item of plan.types) form.append(h('div', { class: 'form-actions' },
      h('span', {}, `${item.emoji} ${item.description}`), h('span', { class: 'spacer' }),
      h('button', { type: 'button', onClick: () => typesForm(item) }, 'Edit'),
      h('button', { type: 'button', class: 'danger', onClick: () => {
        const count = plan.tasks.filter((t) => emojiKey(t.emoji) === emojiKey(item.emoji)).length;
        if (!confirm(`Delete ${item.emoji} ${item.description}?${count ? ` Clear the type on ${count} tasks, including completed tasks?` : ''}`)) return;
        dialog.close();
        commit({ ...plan, types: plan.types.filter((t) => t.id !== item.id),
          tasks: plan.tasks.map((t) => emojiKey(t.emoji) === emojiKey(item.emoji) ? { ...t, emoji: '' } : t) });
      } }, 'Delete')));
    form.append(h('button', { type: 'button', class: 'primary', onClick: () => typesForm(null) }, '+ Add type'),
      h('button', { type: 'button', onClick: () => dialog.close() }, 'Close'));
  } else {
    const emoji = h('input', { name: 'type-emoji', required: true, maxLength: 64, value: type?.emoji || '' });
    const description = h('input', { name: 'type-description', maxLength: 200, value: type?.description || '' });
    form.append(field('Emoji', emoji), field('Description', description), error, formActions(form));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      try {
        const updated = { ...type, id: type?.id || crypto.randomUUID(), emoji: normalizeEmoji(emoji.value), description: description.value.trim() };
        const next = { ...plan, types: type ? plan.types.map((t) => t.id === type.id ? updated : t) : [...plan.types, updated],
          tasks: type ? plan.tasks.map((t) => emojiKey(t.emoji) === emojiKey(type.emoji) ? { ...t, emoji: updated.emoji } : t) : plan.tasks };
        serializePlan(next);
        dialog.close();
        commit(next);
      } catch (err) { error.textContent = err.message; }
    });
  }
  showForm(form);
}

function taskCard(task) {
  const sla = slaState(task.sla);
  const card = h('article', { class: `card${task.done ? ' done' : ''}`, draggable: ready(), dataset: { taskId: task.id, tone: task.done ? 'neutral' : sla.tone } },
    h('div', { class: 'card-top' },
      h('input', { type: 'checkbox', class: 'task-check', checked: task.done, 'aria-label': `Mark ${task.title} ${task.done ? 'open' : 'completed'}`,
        onChange: (event) => commit({ ...currentPlan(), tasks: currentPlan().tasks.map((t) => t.id === task.id ? { ...t, done: event.target.checked } : t) }) }),
      h('button', { type: 'button', class: 'task-title', onClick: () => taskForm(task) },
        task.emoji && h('span', { class: 'task-emoji', role: 'img', 'aria-label': `Task type ${task.emoji}` }, task.emoji), task.title)),
    task.notes && h('p', { class: 'task-notes' }, task.notes),
    h('div', { class: 'card-meta' }, task.products.map((product) => h('span', { class: 'badge', title: `Product: ${product}`, 'aria-label': `Product: ${product}` }, product)),
      h('span', { class: `badge level priority-${task.priority}` }, `${task.priority} priority`),
      h('span', { class: 'badge level' }, `${task.effort} effort`)),
    task.links.length > 0 && h('div', { class: 'links' }, task.links.map((link) => h('a', {
      class: 'context-link', href: safeHttpUrl(link.url), target: '_blank', rel: 'noopener noreferrer',
    }, h('span', { class: 'link-kind' }, linkKind(link.url)), link.title || new URL(link.url).hostname))),
    h('div', { class: 'card-bottom' },
      h('span', { class: 'sla', title: task.sla || 'No SLA' }, task.done ? 'Completed' : sla.text, task.sla && !task.done ? ` · ${task.sla}` : ''),
    ),
  );
  card.addEventListener('dragstart', (event) => {
    if (!ready() || event.target.closest('a, input')) { event.preventDefault(); return; }
    drag = { type: 'task', id: task.id };
    event.dataTransfer.setData('text/plain', task.id);
    event.dataTransfer.effectAllowed = 'move';
    card.classList.add('dragging');
  });
  card.addEventListener('dragend', () => { drag = null; clearDrop(); card.classList.remove('dragging'); });
  card.addEventListener('dragover', (event) => {
    if (!ready() || drag?.type !== 'task' || currentPlan().tasks.find((t) => t.id === drag.id)?.sectionId === task.sectionId) return;
    event.preventDefault();
    event.stopPropagation();
    clearDrop();
    card.closest('.column').classList.add('drop-target');
  });
  card.addEventListener('drop', (event) => {
    if (!ready() || drag?.type !== 'task') return;
    event.preventDefault();
    event.stopPropagation();
    if (currentPlan().tasks.find((t) => t.id === drag.id)?.sectionId !== task.sectionId) commit(moveTask(currentPlan(), drag.id, task.sectionId));
    drag = null;
    clearDrop();
  });
  return card;
}

function column(section) {
  const tasks = visibleTasks(currentPlan(), section.id, query, showCompleted, selectedTypes);
  const filtered = Boolean(query || selectedTypes.length);
  const head = h('div', { class: 'column-head' },
    h('button', { type: 'button', class: 'ghost icon-button drag-handle', draggable: ready(), 'aria-label': `Drag ${section.name} to reorder`, title: 'Drag to reorder; use Edit for keyboard ordering' }, '⋮⋮'),
    h('h2', { class: 'column-title' }, section.name),
    h('span', { class: 'count', 'aria-label': `${tasks.length} visible tasks` }, tasks.length),
    h('button', { type: 'button', class: 'ghost icon-button', onClick: () => sectionForm(section), 'aria-label': `Edit ${section.name}` }, 'Edit'));
  const node = h('section', { class: 'column', dataset: { sectionId: section.id }, 'aria-label': section.name }, head,
    h('div', { class: 'task-list' }, tasks.length ? tasks.map(taskCard) : h('p', { class: 'empty-column' }, filtered ? 'No matching tasks' : 'A little breathing room.', h('br'), filtered ? 'Try another search or task type.' : 'Add a task to get started.')),
    h('button', { type: 'button', class: 'ghost column-add', onClick: () => taskForm(null, section.id) }, '+ Add task'));
  head.querySelector('.drag-handle').addEventListener('dragstart', (event) => {
    if (!ready()) { event.preventDefault(); return; }
    drag = { type: 'section', id: section.id };
    event.dataTransfer.setData('text/plain', section.id);
    event.dataTransfer.effectAllowed = 'move';
  });
  head.querySelector('.drag-handle').addEventListener('dragend', () => { drag = null; clearDrop(); });
  node.addEventListener('dragover', (event) => {
    if (!ready() || !drag || (drag.type === 'section' && drag.id === section.id)) return;
    event.preventDefault();
    clearDrop();
    node.classList.add('drop-target');
  });
  node.addEventListener('drop', (event) => {
    if (!ready() || !drag) return;
    event.preventDefault();
    if (drag.type === 'task' && currentPlan().tasks.find((t) => t.id === drag.id)?.sectionId === section.id) {
      drag = null; clearDrop(); return;
    }
    const next = drag.type === 'task' ? moveTask(currentPlan(), drag.id, section.id)
      : moveSection(currentPlan(), drag.id, section.id);
    drag = null;
    clearDrop();
    commit(next);
  });
  return node;
}

function renderTypeFilter() {
  const types = currentPlan() ? taskTypes(currentPlan()) : [];
  const keys = new Set(types.map(emojiKey));
  selectedTypes = selectedTypes.filter((type) => keys.has(emojiKey(type)));
  $('type-summary').textContent = selectedTypes.length ? `Task types: ${selectedTypes.map((type) => type || 'No type').join(' ')}` : 'Task types: All';
  const signature = JSON.stringify(types);
  if (signature !== typeOptionsKey) {
    typeOptionsKey = signature;
    $('type-options').replaceChildren(...(types.length ? types.map((type) => h('label', { class: 'type-option' },
      h('input', { type: 'checkbox', value: type, onChange: (event) => {
        selectedTypes = selectedTypes.filter((value) => emojiKey(value) !== emojiKey(type));
        if (event.target.checked) selectedTypes.push(type);
        render();
      } }), type || 'No type')) : [h('p', { class: 'form-text' }, 'Add a task to see its type here.')]));
  }
  for (const input of $('type-options').querySelectorAll('input')) input.checked = selectedTypes.some((type) => emojiKey(type) === emojiKey(input.value));
}

function render() {
  const state = store.state;
  const canEdit = ready();
  renderTypeFilter();
  $('add-section').disabled = !canEdit;
  $('manage-types').disabled = !canEdit;
  $('add-task').disabled = !canEdit || !state.plan?.sections.length;
  $('refresh').disabled = !canEdit;
  $('connection').disabled = ['connecting', 'loading', 'saving'].includes(state.status);
  $('welcome-connect').disabled = $('connection').disabled;
  $('connection').textContent = state.login ? `@${state.login}` : 'Connect GitHub';
  const status = $('save-status');
  clearTimeout(savedTimer);
  status.dataset.state = state.message === 'Saved' ? 'saved' : state.status;
  status.textContent = state.status === 'saving' ? 'Saving…' : state.status === 'connecting' ? 'Connecting…'
    : state.status === 'loading' ? 'Loading…' : state.status === 'error' ? 'Not saved'
      : state.message === 'Saved' ? '✓ Saved' : state.status === 'ready' ? 'GitHub synced' : '';
  if (state.message === 'Saved') savedTimer = setTimeout(() => { status.dataset.state = 'ready'; }, 2400);
  const notice = uiError || (state.status === 'error' ? state.message : state.message.startsWith('Conflict:') ? state.message : '') || storageWarning;
  $('notice').hidden = !notice;
  $('notice').classList.toggle('error', Boolean(uiError) || state.status === 'error');
  $('notice-text').textContent = notice;
  $('retry').hidden = state.status !== 'error';
  $('board').hidden = !state.plan;
  $('welcome').hidden = Boolean(state.plan);
  $('board').inert = !canEdit;
  $('board').setAttribute('aria-busy', ['loading', 'saving'].includes(state.status) ? 'true' : 'false');
  if (state.plan) $('board').replaceChildren(...(state.plan.sections.length ? state.plan.sections.map(column)
    : [h('p', { class: 'no-sections' }, 'No sections yet. Use + Section to make room for your tasks.')]));
  else $('board').replaceChildren();
}

$('add-section').addEventListener('click', () => sectionForm());
$('manage-types').addEventListener('click', () => typesForm());
$('add-task').addEventListener('click', () => taskForm());
$('connection').addEventListener('click', connectionForm);
$('welcome-connect').addEventListener('click', connectionForm);
$('retry').addEventListener('click', () => { uiError = ''; store.retry().catch(report); });
$('refresh').addEventListener('click', () => store.refresh().catch(report));
$('search').addEventListener('input', (event) => { query = event.target.value; render(); });
$('show-completed').addEventListener('change', (event) => { showCompleted = event.target.checked; render(); });
$('clear-types').addEventListener('click', () => { selectedTypes = []; render(); });
document.addEventListener('click', (event) => { if (!event.target.closest('#type-filter')) $('type-filter').open = false; });
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && $('type-filter').open) { $('type-filter').open = false; $('type-summary').focus(); }
});
window.addEventListener('beforeunload', (event) => {
  if (!store.pending) return;
  event.preventDefault();
  event.returnValue = '';
});
window.addEventListener('focus', () => { if (!dialog.open) store.refresh().catch(report); });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !dialog.open) store.refresh().catch(report);
});
let lastDay = localISO();
setInterval(() => {
  const day = localISO();
  if (day !== lastDay) { lastDay = day; render(); }
}, 30000);

render();
try {
  const remembered = localStorage.getItem(TOKEN_KEY);
  if (remembered) store.connect(remembered).catch(report);
} catch {
  storageWarning = 'Browser token storage is unavailable. Connect GitHub for this session only.';
  render();
}
