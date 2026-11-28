import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { once } from 'node:events';
import { setTimeout } from 'node:timers/promises';
import { startStudio } from './server.cjs';

const [origin = 'http://127.0.0.1:4573', debugging = 'http://127.0.0.1:4591', output = 'docs/ether/studio-preview'] = process.argv.slice(2);
const targets = await (await fetch(debugging + '/json/list')).json();
const target = targets.find(item => item.type === 'page' && (item.url === 'about:blank' || item.url.startsWith(origin))) ||
  await (await fetch(debugging + '/json/new?about:blank', { method: 'PUT' })).json();
assert(target, 'Use a dedicated Chromium debugging profile with a blank tab.');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await once(socket, 'open');
const requests = new Map();
const exceptions = [];
const failures = [];
let serial = 0;
let allowTestDialog = false;
socket.addEventListener('message', event => {
  const message = JSON.parse(event.data);
  if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails);
  if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') failures.push(message.params.entry.text);
  if (message.method === 'Page.javascriptDialogOpening' && allowTestDialog) {
    void call('Page.handleJavaScriptDialog', { accept: true });
  }
  if (message.id) {
    const request = requests.get(message.id);
    requests.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  }
});
function call(method, params = {}) {
  const id = ++serial;
  socket.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => requests.set(id, { resolve, reject }));
}
async function evaluate(expression) {
  const { result, exceptionDetails } = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
  return result.value;
}
async function waitFor(expression) {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (await evaluate(expression)) return;
    await setTimeout(100);
  }
  throw new Error('Timed out: ' + expression + '\n' + JSON.stringify({ exceptions, failures }) +
    '\n' + await evaluate('document.body?.innerText'));
}
function size(width, height, mobile) {
  return call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
}
const click = selector => evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
async function shot(name) {
  await setTimeout(150);
  const { data } = await call('Page.captureScreenshot', { format: 'png', fromSurface: true });
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, name + '.png'), Buffer.from(data, 'base64'));
}
async function browserWrites() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ether-studio-browser-'));
  let studio;
  allowTestDialog = true;
  try {
    await mkdir(path.join(root, 'source', '_posts'), { recursive: true });
    await writeFile(path.join(root, '_config.yml'), 'title: ÉTHER\nauthor: Natsuki\nsource_dir: source\n');
    await writeFile(path.join(root, 'source', '_posts', 'sample.md'), '---\ntitle: Browser QA\n---\nStarting text\n');
    await cp(new URL('../../source/ether/', import.meta.url), path.join(root, 'source', 'ether'), { recursive: true });
    studio = await startStudio({ directory: root, port: 0 });
    await size(1280, 900, false);
    await call('Page.navigate', { url: studio.url + '/' });
    await waitFor("document.querySelector('#doc-title').textContent === 'Browser QA'");
    await click('.new-button');
    await evaluate("document.querySelector('#dialog-body input').value = 'New QA draft'");
    await click('#dialog-body .primary');
    await waitFor("document.querySelector('#doc-title').textContent === 'New QA draft'");
    await evaluate("document.querySelector('.cm-content').focus()");
    await call('Input.insertText', { text: 'Autosaved paragraph' });
    await waitFor("document.querySelector('#save-state').textContent.includes('已保存到本机')");
    const directory = path.join(root, 'source', '_drafts');
    const fileName = (await readdir(directory))[0];
    const draft = path.join(directory, fileName);
    assert.match(await readFile(draft, 'utf8'), /Autosaved paragraph/);
    await click('nav [data-section=settings]');
    await evaluate("document.querySelector('#manager label input[type=checkbox]').click()");
    await evaluate("document.querySelector('#recent button[title^=\"drafts/\"]').click()");
    await waitFor("!document.querySelector('#active-editor').hidden");
    await evaluate("document.querySelector('.cm-content').focus()");
    await call('Input.insertText', { text: 'Recovered text' });
    await waitFor("document.querySelector('#save-state').textContent.includes('未保存')");
    await click('.tab.current button:last-child');
    await waitFor("document.querySelector('#doc-title').textContent === 'Browser QA'");
    await evaluate("document.querySelector('#recent button[title^=\"drafts/\"]').click()");
    await waitFor("document.querySelector('#dialog').open && document.querySelector('#dialog-title').textContent.includes('恢复')");
    await click('#dialog-body .primary');
    await waitFor("document.querySelector('.cm-content').innerText.includes('Recovered text')");
    await click('#save');
    await waitFor("document.querySelector('#save-state').textContent.includes('已保存到本机')");
    assert.match(await readFile(draft, 'utf8'), /Recovered text/);
    await writeFile(draft, '---\ntitle: External revision\n---\nExternal body\n');
    await waitFor("!document.querySelector('#conflict').hidden");
    await click('[data-action=compare]');
    await waitFor("document.querySelector('#dialog-body .diff')?.innerText.includes('External body')");
    await evaluate("[...document.querySelectorAll('#dialog-body button')].find(b => b.textContent === '重新读取磁盘').click()");
    await waitFor("document.querySelector('#doc-title').textContent === 'External revision'");
    assert.match(await readFile(draft, 'utf8'), /External body/);
  } finally {
    allowTestDialog = false;
    if (studio) {
      await call('Page.navigate', { url: 'about:blank' });
      await studio.close();
    }
    await rm(root, { recursive: true, force: true });
  }
}
try {
  await Promise.all(['Page.enable', 'Runtime.enable', 'Log.enable'].map(method => call(method)));
  await size(1440, 980, false);
  await call('Page.navigate', { url: origin + '/' });
  await waitFor("document.querySelector('#preview-frame')?.contentDocument?.querySelector('.post .body p')");
  await waitFor("document.querySelector('#mio')?.naturalWidth > 0");
  await evaluate("if (document.documentElement.dataset.theme === 'dark') document.querySelector('#theme').click()");
  assert.equal(await evaluate("document.querySelector('#preview-frame').contentDocument.documentElement.dataset.theme"), 'light');
  const text = await evaluate("document.querySelector('.cm-content').innerText");
  assert.equal(text.length > 100, true);
  await click('[data-size=phone]');
  await waitFor("document.querySelector('#preview-frame').contentWindow.innerWidth === 390");
  await click('[data-size=tablet]');
  await waitFor("document.querySelector('#preview-frame').contentWindow.innerWidth === 768");
  await click('[data-size=desktop]');
  await shot('light');
  await click('#theme');
  assert.equal(await evaluate('document.documentElement.dataset.theme'), 'dark');
  await shot('nuit');
  await click('[data-action=focus]');
  assert(await evaluate("document.querySelector('#studio-grid').classList.contains('focus-mode')"));
  await click('#focus-settings');
  assert(await evaluate("document.querySelector('#dialog').open && document.querySelectorAll('#dialog input[type=range]').length === 3"));
  await click('#close-dialog');
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
  assert.equal(await evaluate("document.querySelector('#studio-grid').classList.contains('focus-mode')"), false);
  await click('[data-action=properties]');
  assert(await evaluate("document.querySelector('#dialog').open && document.querySelector('#dialog-body label')"));
  await click('#close-dialog');
  await click('[data-action=search]');
  await waitFor("document.querySelector('.cm-panel input[name=search]')");
  await evaluate("document.querySelector('.cm-panel button[name=close]').click()");
  await click('nav [data-section=media]');
  await waitFor("document.querySelectorAll('.media-item').length > 5");
  await click('#recent button[title^="posts/"]');
  await waitFor("!document.querySelector('#active-editor').hidden");
  await size(390, 844, true);
  await waitFor("document.querySelector('#studio-grid').classList.contains('no-sidebar')");
  assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'));
  await click('.document-actions [data-action=preview]');
  await waitFor("document.querySelector('#studio-grid').classList.contains('mobile-preview')");
  await click('.mobile-back');
  assert(await evaluate("!document.querySelector('#studio-grid').classList.contains('mobile-preview')"));
  await shot('mobile');
  await browserWrites();
  assert.deepEqual(exceptions, []);
  assert.deepEqual(failures, []);
  console.log('Desktop Light/Nuit, focus, properties, search, media, mobile preview, autosave, recovery and external conflict passed.');
} finally {
  socket.close();
}
