'use strict';

const PLAN_VERSION = 3;
const MAX_PLAN_BYTES = 1024 * 1024;
const DEFAULT_SECTIONS = ['BitTights', 'Riskrollers', 'Stakeholders', 'Personal', 'Others'];
const LEVELS = ['high', 'medium', 'low'];
const DEFAULT_TYPES = [['✉️', 'Read messages'], ['📝', 'Write'], ['🔎', 'Investigate'], ['💬', 'Discuss'],
  ['📅', 'Meet'], ['✅', 'Follow up'], ['🛠️', 'Build'], ['📚', 'Learn']];

class PlanError extends Error {
  constructor(message) {
    super(`${message} The GitHub file has not been overwritten.`);
    this.name = 'PlanError';
  }
}

function validLogin(login) {
  return typeof login === 'string' && /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(login);
}

function emptyPlan(owner) {
  if (!validLogin(owner)) throw new PlanError('Invalid GitHub login.');
  return {
    version: PLAN_VERSION,
    owner,
    sections: DEFAULT_SECTIONS.map((name, i) => ({ id: `section-${i + 1}`, name })),
    tasks: [],
    types: DEFAULT_TYPES.map(([emoji, description], i) => ({ id: `type-${i + 1}`, emoji, description })),
  };
}

function safeHttpUrl(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function calendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1000) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date.getTime() / 86400000 : null;
}

function localISO(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function slaState(sla, today = localISO()) {
  if (!sla) return { tone: 'neutral', text: 'No SLA' };
  const due = calendarDay(sla);
  const now = calendarDay(today);
  if (due === null || now === null) throw new PlanError('Invalid SLA date.');
  const days = due - now;
  return {
    tone: days <= 0 ? 'danger' : days <= 3 ? 'warn' : 'neutral',
    text: days < 0 ? `${-days}d overdue` : days === 0 ? 'Due today' : `Due in ${days}d`,
  };
}

function linkKind(value) {
  const safe = safeHttpUrl(value);
  if (!safe) return 'Link';
  const url = new URL(safe);
  const host = url.hostname.toLowerCase();
  if (host === 'figma.com' || host.endsWith('.figma.com')) return 'Figma';
  if (host === 'slack.com' || host.endsWith('.slack.com')) return 'Slack';
  if (host.includes('confluence') || /^\/wiki(?:\/|$)/i.test(url.pathname)) return 'Confluence';
  if (host.includes('jira') || /\/browse\/[a-z][a-z\d_]*-\d+/i.test(url.pathname)) return 'Jira';
  return 'Link';
}

function normalizeEmoji(value) {
  const emoji = value.trim().normalize('NFC');
  if (!emoji) return '';
  const segments = [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(emoji)];
  if (segments.length !== 1 || !/\p{Extended_Pictographic}|\p{Emoji_Presentation}|[0-9#*]\uFE0F?\u20E3/u.test(emoji)) {
    throw new PlanError('Task type must be a single emoji, or left blank.');
  }
  return emoji;
}

function emojiKey(emoji = '') {
  return emoji.replace(/\uFE0F/g, '');
}

function taskTypes(plan) {
  const types = new Map();
  for (const task of plan.tasks) {
    const emoji = task.emoji || '';
    if (!types.has(emojiKey(emoji))) types.set(emojiKey(emoji), emoji);
  }
  return [...types.values()];
}

function normalizePlan(raw, owner) {
  const fail = (message) => { throw new PlanError(`Invalid plan: ${message}`); };
  const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
  const text = (value, name, limit, fallback) => {
    if (value === undefined && fallback !== undefined) return fallback;
    if (typeof value !== 'string' || value.length > limit) fail(`${name} must be text (up to ${limit} characters).`);
    return value;
  };
  if (!record(raw)) fail('expected an object.');
  if (raw.version !== undefined && (!Number.isSafeInteger(raw.version) || raw.version < 1 || raw.version > PLAN_VERSION)) {
    throw new PlanError(`Unsupported plan version ${String(raw.version)}; this app supports version ${PLAN_VERSION}. Update the app before editing.`);
  }
  if (!validLogin(owner) || (raw.owner !== undefined
    && (typeof raw.owner !== 'string' || raw.owner.toLowerCase() !== owner.toLowerCase()))) {
    fail('owner does not match the connected GitHub account.');
  }
  if (!Array.isArray(raw.sections) || !Array.isArray(raw.tasks)) fail('sections and tasks must be arrays.');
  if (raw.sections.length > 100 || raw.tasks.length > 5000) fail('too many sections or tasks.');
  const sectionIds = new Set();
  const taskIds = new Set();
  const identifier = (value, ids) => {
    if (typeof value !== 'string' || !value.trim() || value.length > 100 || ids.has(value)) fail('missing or duplicate identifier.');
    ids.add(value);
    return value;
  };
  const sections = raw.sections.map((section) => {
    if (!record(section)) fail('invalid section.');
    const name = text(section.name, 'Section name', 100).trim();
    if (!name) fail('section names cannot be empty.');
    return { ...section, id: identifier(section.id, sectionIds), name };
  });
  const tasks = raw.tasks.map((task, index) => {
    if (!record(task)) fail('invalid task.');
    const id = identifier(task.id, taskIds);
    if (!sectionIds.has(task.sectionId)) fail('task refers to a missing section.');
    const title = text(task.title, 'Task title', 300).trim();
    if (!title) fail('task titles cannot be empty.');
    const level = (value, name) => {
      if (value === undefined) return 'medium';
      if (!LEVELS.includes(value)) fail(`invalid ${name}.`);
      return value;
    };
    const sla = text(task.sla, 'SLA', 10, '');
    if (sla && calendarDay(sla) === null) fail('invalid SLA date.');
    if (task.done !== undefined && typeof task.done !== 'boolean') fail('done must be boolean.');
    const createdAt = task.createdAt ?? raw.tasks.length - index;
    if (!Number.isSafeInteger(createdAt) || createdAt < 0) fail('invalid creation timestamp.');
    const links = task.links === undefined ? [] : task.links;
    if (!Array.isArray(links) || links.length > 30) fail('links must be an array of up to 30 links.');
    const { label, ...rest } = task;
    let sourceProducts = task.products === undefined ? [] : task.products;
    if (!Array.isArray(sourceProducts)) fail('products must be an array of up to 20 products.');
    if ((raw.version ?? 1) < 3) {
      const legacy = text(label, 'Product', 100, '');
      sourceProducts = [legacy, ...sourceProducts];
    } else if (label !== undefined) fail('version 3 tasks store products, not label.');
    if (sourceProducts.length > 21) fail('products must be an array of up to 20 products.');
    const products = normalizeProducts(sourceProducts.map((product) => text(product, 'Product', 100)));
    if (products.length > 20) fail('products must be an array of up to 20 products.');
    return {
      ...rest, id, title, sectionId: task.sectionId, products,
      emoji: normalizeEmoji(text(task.emoji, 'Task type emoji', 64, '')),
      createdAt,
      notes: text(task.notes, 'Notes', 20000, ''),
      sla, priority: level(task.priority, 'priority'), effort: level(task.effort, 'effort'),
      done: task.done ?? false,
      links: links.map((link) => {
        if (!record(link)) fail('invalid link.');
        const url = text(link.url, 'URL', 4000);
        if (!safeHttpUrl(url)) fail('links must use HTTP/HTTPS and cannot contain credentials.');
        return { ...link, title: text(link.title, 'Link title', 200, ''), url };
      }),
    };
  });
  const sourceTypes = raw.types === undefined ? (raw.version >= 2 ? null : emptyPlan(owner).types) : raw.types;
  if (!Array.isArray(sourceTypes) || sourceTypes.length > 100) fail('types must be an array of up to 100 types.');
  const typeIds = new Set();
  const emojis = new Set();
  const types = sourceTypes.map((type) => {
    if (!record(type)) fail('invalid type.');
    const emoji = normalizeEmoji(text(type.emoji, 'Type emoji', 64));
    if (!emoji || emojis.has(emojiKey(emoji))) fail('type emojis must be nonempty and unique.');
    emojis.add(emojiKey(emoji));
    return { ...type, id: identifier(type.id, typeIds), emoji, description: text(type.description, 'Type description', 200, '') };
  });
  for (const task of tasks) {
    if (task.emoji && !emojis.has(emojiKey(task.emoji))) {
      if (raw.version >= 2) fail('task refers to an unknown type.');
      let id = `imported-type-${types.length + 1}`;
      while (typeIds.has(id)) id += '-imported';
      typeIds.add(id);
      types.push({ id, emoji: task.emoji, description: '' });
      emojis.add(emojiKey(task.emoji));
    }
  }
  if (types.length > 100) fail('too many types.');
  return { ...raw, version: PLAN_VERSION, owner, sections, tasks, types };
}

function serializePlan(plan) {
  const result = `${JSON.stringify(normalizePlan(plan, plan.owner), null, 2)}\n`;
  if (new TextEncoder().encode(result).length > MAX_PLAN_BYTES) throw new PlanError('Plan exceeds the 1 MiB Contents API limit.');
  return result;
}

function parsePlan(text, owner) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX_PLAN_BYTES) {
    throw new PlanError('Plan exceeds the 1 MiB Contents API limit.');
  }
  let raw;
  try { raw = JSON.parse(text); } catch { throw new PlanError('The plan is not valid JSON.'); }
  return normalizePlan(raw, owner);
}

function moveTask(plan, taskId, sectionId, beforeId = null) {
  if (!plan.sections.some((s) => s.id === sectionId)) throw new PlanError('Destination section not found.');
  const task = plan.tasks.find((t) => t.id === taskId);
  if (!task) throw new PlanError('Task not found.');
  if (taskId === beforeId) return plan;
  const tasks = plan.tasks.filter((t) => t.id !== taskId);
  const before = beforeId === null ? -1 : tasks.findIndex((t) => t.id === beforeId && t.sectionId === sectionId);
  if (beforeId !== null && before === -1) throw new PlanError('Destination task not found.');
  tasks.splice(before === -1 ? tasks.length : before, 0, { ...task, sectionId });
  return { ...plan, tasks };
}

function moveSection(plan, id, beforeId = null) {
  const section = plan.sections.find((s) => s.id === id);
  if (!section) throw new PlanError('Section not found.');
  if (id === beforeId) return plan;
  const sections = plan.sections.filter((s) => s.id !== id);
  const before = beforeId === null ? -1 : sections.findIndex((s) => s.id === beforeId);
  if (beforeId !== null && before === -1) throw new PlanError('Destination section not found.');
  sections.splice(before === -1 ? sections.length : before, 0, section);
  return { ...plan, sections };
}

function visibleTasks(plan, sectionId, query = '', showCompleted = false, selectedTypes = []) {
  const term = query.trim().toLowerCase();
  const types = new Set(selectedTypes.map(emojiKey));
  return plan.tasks.filter((task) => task.sectionId === sectionId && (showCompleted || !task.done)
    && (!types.size || types.has(emojiKey(task.emoji)))
    && [task.title, ...task.products, task.emoji, task.notes, task.priority, task.effort, task.sla,
      ...task.links.flatMap((link) => [link.title, link.url])].join(' ').toLowerCase().includes(term))
    .sort((a, b) => taskScore(b) - taskScore(a)
      || LEVELS.indexOf(a.priority) - LEVELS.indexOf(b.priority)
      || (b.createdAt || 0) - (a.createdAt || 0));
}

function taskScore(task) {
  return LEVELS.indexOf(task.effort) - LEVELS.indexOf(task.priority);
}

// Trims, drops blanks and removes case-insensitive duplicates, keeping the first spelling.
function normalizeProducts(products) {
  const seen = new Set();
  return products.map((product) => product.trim()).filter((product) => {
    const key = product.toLowerCase();
    if (!product || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function productSuggestions(plan) {
  return normalizeProducts(['GBM', 'GBMUI', 'TTS', 'TTUI', ...plan.tasks.flatMap((t) => t.products)]);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    PLAN_VERSION, MAX_PLAN_BYTES, DEFAULT_SECTIONS, LEVELS, PlanError, validLogin, emptyPlan,
    safeHttpUrl, calendarDay, localISO, slaState, linkKind, normalizePlan, serializePlan, parsePlan,
    moveTask, moveSection, visibleTasks, productSuggestions, normalizeProducts, normalizeEmoji, emojiKey, taskTypes,
  };
}
