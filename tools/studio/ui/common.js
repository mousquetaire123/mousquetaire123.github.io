export const $ = selector => document.querySelector(selector);
export const $$ = selector => [...document.querySelectorAll(selector)];
const session = $('meta[name=studio-session]').content;

export async function api(route, value) {
  const headers = { 'X-Studio-Session': session };
  const options = { headers };
  if (value !== undefined) {
    options.method = 'POST';
    headers['Content-Type'] = value instanceof Blob ? 'application/octet-stream' : 'application/json';
    options.body = value instanceof Blob ? value : JSON.stringify(value);
  }
  const response = await fetch('/api/' + route, options);
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

export const query = (route, params) => route + '?' + new URLSearchParams(params);
export const mediaUrl = id => '/media/' + id.split('/').map(encodeURIComponent).join('/');
export const date = value => new Date(value).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

const icons = {
  panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  moon: '<path d="M20.9 13.4A8.8 8.8 0 0 1 10.6 3 9 9 0 1 0 21 13.4Z"/>',
  focus: '<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M9 12h6m-3-3v6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  grid: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
  article: '<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/>',
  draft: '<path d="M12 5H5v15h14v-7M10 14l2.6-.8L20 5.8 18.2 4l-7.4 7.4z"/>',
  pages: '<path d="M8 4h11v15H8zM5 7H4v14h12"/>',
  tag: '<path d="M3 4h8l9 9-7 7-10-10z"/><circle cx="7.5" cy="8" r="1.1"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="9" r="1.5"/><path d="m4 17 5-5 4 4 3-3 5 4"/>',
  history: '<path d="M3 11a9 9 0 1 1 3 7m-3-7V5m0 6h6m3-4v5l3 2"/>',
  build: '<path d="m12 3 9 4.5-9 4.5-9-4.5zM3 12l9 4.5 9-4.5M3 16.5 12 21l9-4.5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3m0 12v3M3 12h3m12 0h3M6 6l2 2m8 8 2 2M6 18l2-2m8-8 2-2"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  sliders: '<path d="M4 6h7m4 0h5M4 12h3m4 0h9M4 18h10m4 0h2"/><circle cx="13" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="16" cy="18" r="2"/>',
  eye: '<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.5"/>',
  save: '<path d="M5 4h12l3 3v13H4V4zm2 0v6h9V4M8 20v-6h8v6"/>',
  undo: '<path d="M4 10h10a5 5 0 0 1 0 10m-5-5-5-5 5-5"/>',
  redo: '<path d="M20 10H10a5 5 0 0 0 0 10m5-5 5-5-5-5"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  link: '<path d="m10 13 4-4m-5 1 3-3a3.5 3.5 0 0 1 5 5l-3 3m1-1-3 3a3.5 3.5 0 0 1-5-5l3-3"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  desktop: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v3m-4 0h8"/>',
  tablet: '<rect x="5" y="4" width="14" height="16" rx="2"/><path d="M11 17h2"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>'
};

export function icon(node, name) {
  node.querySelector('svg')?.remove();
  node.insertAdjacentHTML('afterbegin', '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">' + icons[name] + '</svg>');
}

export function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value == null || value === false) continue;
    if (typeof value === 'function') node.addEventListener(name, value);
    else if (value === true) node.setAttribute(name, '');
    else node.setAttribute(name, value);
  }
  for (const child of children.flat()) if (child != null && child !== false) node.append(child);
  return node;
}

export function button(label, click, options = {}) {
  const result = el('button', { class: options.class || 'button', click, type: 'button' }, label);
  if (options.icon) icon(result, options.icon);
  return result;
}

export function select(options, current, label) {
  const result = el('select', { 'aria-label': label }, options.map(item => {
    const [value, text] = typeof item === 'string' ? [item, item] : item;
    return el('option', { value }, text);
  }));
  result.value = current ?? '';
  return result;
}

export function labeled(label, input) { return el('label', {}, el('span', {}, label), input); }

let toastTimeout;
export function notice(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => { toast.hidden = true; }, 5500);
}

export function dialog(title, ...children) {
  delete $('#dialog').dataset.dirty;
  $('#dialog-title').textContent = title;
  $('#dialog-body').replaceChildren(...children.flat().filter(child => child != null && child !== false));
  if (!$('#dialog').open) $('#dialog').showModal();
}

export function closeDialog() {
  const modal = $('#dialog');
  if (modal.dataset.dirty && !window.confirm('放弃面板中未保存的修改？')) return;
  modal.close();
}
export const report = error => notice(error.message);
export const run = fn => (...args) => {
  try { return Promise.resolve(fn(...args)).catch(report); }
  catch (error) { report(error); }
};
