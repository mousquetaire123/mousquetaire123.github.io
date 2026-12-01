// Run against a local preview and a dedicated Chromium debugging profile.
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const [base, debugging, output, option] = process.argv.slice(2);
const tabs = await (await fetch(debugging + '/json/list')).json();
const socket = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl);
await new Promise(resolve => socket.addEventListener('open', resolve, {once:true}));
let sequence = 0;
const pending = new Map(), errors = [], optionalAssets = [];
socket.onmessage = ({data}) => {
  const m = JSON.parse(data);
  if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
    const {url, text} = m.params.entry;
    const unavailableThemeFont = /^https:\/\/at\.alicdn\.com\/t\/c\/font_[\w-]+\.(woff2?|ttf)$/.test(url) &&
      text.includes('ERR_NETWORK_ACCESS_DENIED');
    (unavailableThemeFont ? optionalAssets : errors).push(url + ' ' + text);
  }
};
async function call(method, params = {}) {
  const id = ++sequence;
  const response = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('Chromium response timed out: ' + method));
    }, 10000);
    pending.set(id, message => {
      clearTimeout(timer);
      resolve(message);
    });
  });
  socket.send(JSON.stringify({id,method,params}));
  const message = await response;
  if (message.error) throw Error(message.error.message);
  return message.result;
}
async function js(expression) {
  const r = await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception.description);
  return r.result.value;
}
const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
async function open(route) {
  await call('Page.navigate',{url:base + route});
  await ready(route);
}
async function ready(route) {
  const pathname = new URL(route,base).pathname;
  for(let i=0;i<100;i++){
    if(await js(`location.pathname===${JSON.stringify(pathname)} && document.readyState!=='loading' && !!document.querySelector('#nav .menu small')`)) break;
    await delay(100);
  }
  assert.equal(await js('location.pathname'),pathname);
  assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'),true,route+' overflows');
  assert.ok(await js("document.querySelector('#main').innerText.trim().length"),route);
  await delay(300);
}
async function shot(name) {
  for (let i = 0; i < 60; i++) {
    const settled = await js(`(() => {
      const img = document.querySelector('#imgs > img');
      const target = window.etherHero(document.documentElement.dataset.theme === 'dark');
      return img.complete && img.naturalWidth > 0 &&
        img.currentSrc === new URL(target, location.href).href &&
        document.querySelectorAll('#imgs > img').length === 1;
    })()`);
    if (settled) break;
    assert.ok(i < 59, 'Theme cover did not settle before screenshot');
    await delay(100);
  }
  const capture = await call('Page.captureScreenshot',{format:'png'});
  await writeFile(output+'/'+name+'.png',Buffer.from(capture.data,'base64'));
}
async function size(width,height,mobile=false) {
  await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
  await call('Emulation.setTouchEmulationEnabled',{enabled:mobile});
}
async function click(selector, touch = false) {
  const hit = `(() => {
    const item = document.querySelector(${JSON.stringify(selector)});
    if (!item) return null;
    item.scrollIntoView({behavior:'instant',block:item.closest('#nav, dialog, #ether-mascot, .hero-foot') ? 'nearest' : 'center'});
    const rect = item.getBoundingClientRect();
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    return item.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
  })()`;
  let point;
  for (let i = 0; i < 18 && !point; i++) {
    point = await js(hit);
    if (!point) await delay(60);
  }
  assert.ok(point, selector + ' is covered or outside the viewport');
  if (touch) {
    await call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
    await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  } else {
    await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
    await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
  }
}
async function key(key, code, windowsVirtualKeyCode) {
  for (const type of ['keyDown','keyUp']) await call('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode});
}
async function chooseTheme(mode) {
  await click('.theme-trigger');
  await click(`[data-theme-choice="${mode}"]`);
  assert.equal(await js("document.documentElement.dataset.theme || 'light'"),mode);
}
async function verifyScrollBottom(route, width, height, mobile = false) {
  await size(width,height,mobile);
  await open(route);
  const extent = 'document.scrollingElement.scrollHeight - innerHeight';
  const initial = await js(extent);
  assert.ok(initial > 0, route + ' must scroll');
  assert.equal(await js("getComputedStyle(document.scrollingElement).overscrollBehaviorY"),'none');
  for (const deltaY of [initial + height, height]) {
    await call('Input.dispatchMouseEvent',{
      type:'mouseWheel',x:Math.floor(width / 2),y:Math.floor(height / 2),deltaX:0,deltaY
    });
    await delay(450);
    assert.equal(await js(extent),initial,route + ' changed height while scrolling');
    assert.ok(Math.abs(await js('scrollY') - initial) <= 1,route + ' did not stay at the bottom');
  }
}
try {
  await mkdir(output,{recursive:true});
  await call('Runtime.enable'); await call('Log.enable'); await call('Page.enable');
  // Reproducible Mio screenshots while keeping random selection enabled in the site.
  await call('Page.addScriptToEvaluateOnNewDocument',{source:
    "const originalRandom = Math.random; let draws = 0; Math.random = () => ++draws <= 4 ? 0 : originalRandom()"});
  await size(1440,900);
  await open('/');
  await chooseTheme('light');
  await open('/');
  await shot('desktop');
  await key('Tab','Tab',9);
  await delay(250);
  assert.equal(await js("document.activeElement.textContent.trim()"),'跳至正文');
  assert.equal(await js("getComputedStyle(document.activeElement).outlineWidth"),'3px');
  await key('Enter','Enter',13);
  assert.equal(await js("document.activeElement.id"),'main');
  await open('/');
  await click('.open-search');
  await delay(300);
  assert.ok(await js("document.activeElement.matches('.ether-search input')"));
  await call('Input.insertText',{text:'没有匹配的词991'});
  assert.equal(await js("document.querySelector('.ether-search [role=status]').textContent"),'没有找到相关文章');
  await key('Escape','Escape',27);
  assert.equal(await js("document.querySelector('.ether-search').open"),false);
  await click('.open-search');
  await js("document.activeElement.select()");
  await call('Input.insertText',{text:'修钟表'});
  assert.equal(await js("document.querySelector('.ether-search li a')?.textContent"),'修钟表的人');
  const clock = '/2026/07/03/My-New-Post/';
  await click('.ether-search li a');
  await ready(clock);
  assert.equal(await js("document.querySelector('#brand h1').textContent"),'修钟表的人');
  await open('/');
  await chooseTheme('dark');
  await open('/');
  assert.equal(await js('document.documentElement.dataset.theme'),'dark');
  await shot('nuit');
  await chooseTheme('light');
  const posts=await (await fetch(base+'/ether/articles.json')).json();
  assert.ok(posts.some(p=>p.title === 'Hello World'));
  assert.ok(posts.some(p=>p.title === '修钟表的人' && p.url === clock));
  assert.ok(posts.every(p=>!p.url.startsWith('/__reading/')));
  await open('/');
  await click('#nav a[href="/archives/"]');
  await ready('/archives/');
  assert.equal(await js(`document.querySelector('.collapse .title a[href="${clock}"]').textContent`),'修钟表的人');
  await click(`.collapse .title a[href="${clock}"]`);
  await ready(clock);
  for(const route of [...posts.map(p=>p.url),'/archives/2026/','/archives/2026/07/','/categories/','/tags/','/about/','/literature/']) await open(route);
  assert.equal(await js("document.querySelectorAll('.book').length"),3);
  await js("document.querySelector('.ether-illustration').scrollIntoView({behavior:'instant',block:'center'})");
  await shot('literature');
  await open('/about/');
  assert.ok(await js("Array.from(document.querySelectorAll('.post a')).some(link => new URL(link.href).pathname === '/about/mio/')"));
  await shot('about');
  await open('/about/mio/');
  if (await js("document.querySelector('.mascot-profile-setting button').getAttribute('aria-pressed') === 'true'")) {
    await click('.mascot-profile-setting button');
  }
  await click('.mascot-profile-setting button');
  await js("document.querySelector('.mascot-trigger img').decode()");
  await click('.mascot-trigger');
  await click('.mascot-search');
  await key('Escape','Escape',27);
  await click('.mascot-trigger');
  await click('.mascot-top');
  await delay(800);
  assert.ok(await js('scrollY < 5'));
  await click('.mascot-trigger');
  await click('.mascot-close');
  await click('.mascot-trigger');
  await click('.mascot-literature');
  await ready('/literature/');
  await open('/about/mio/');
  assert.equal(await js("document.querySelector('.mascot-toggle').getAttribute('aria-pressed')"),'true');
  await click('.mascot-profile-setting button');
  await js("document.querySelector('.character-portrait').scrollIntoView({behavior:'instant',block:'center'})");
  await js("document.querySelector('.character-portrait img').decode()");
  assert.equal(await js("document.querySelectorAll('.mio-expressions img').length"),4);
  await shot('about-mio');
  await open('/404.html');
  assert.ok(await js("document.querySelector('.ether-illustration').src.endsWith('mio-lost.webp')"));
  await js("document.querySelector('.ether-illustration').scrollIntoView({behavior:'instant',block:'center'})");
  await shot('404');
  for (const [width,height] of [[390,844],[446,900]]) {
    await size(width,height,true);
    await open('/');
    await chooseTheme('light');
    await shot('mobile-' + width + '-light');
    assert.ok(await js("document.querySelector('#imgs img').currentSrc.includes('/mobile/mio-hero-light')"));
    await chooseTheme('dark');
    await shot('mobile-' + width + '-nuit');
    assert.ok(await js("document.querySelector('#imgs img').currentSrc.includes('/mobile/mio-hero-nuit')"));
  }
  await size(390,844,true);
  await open('/');
  await chooseTheme('light');
  await click('.hero-foot a',true);
  await delay(800);
  assert.ok(await js("document.querySelector('.index .divider').getBoundingClientRect().top < innerHeight / 2"));
  assert.ok(await js(`document.querySelector('.segments .info h3 a[href="${clock}"]').closest('.info')
    .querySelector('.excerpt').textContent.trim().startsWith('凌晨四点，')`));
  await click(`.segments .info h3 a[href="${clock}"]`,true);
  await ready(clock);
  await key('Tab','Tab',9);
  await key('Tab','Tab',9);
  assert.ok(await js("document.activeElement.matches('#nav .toggle:focus-visible')"));
  await key('Enter','Enter',13);
  await shot('mobile-nav');
  assert.deepEqual(await js("[...document.querySelectorAll('#ether-menu nav a')].map(a=>a.firstChild.nextSibling.textContent)"),['首页','文学','归档','关于']);
  await key('Escape','Escape',27);
  await delay(100);
  assert.ok(await js("document.activeElement.matches('#nav .toggle')"));
  await click('#nav .toggle',true);
  await click('#ether-menu a[href="/literature/"]',true);
  await ready('/literature/');
  assert.ok(await js("getComputedStyle(document.querySelector('.library-intro')).textAlign === 'center' && !document.querySelector('.library-public')"));
  await click('.library-intro a',true);
  await ready('/about/');
  assert.equal(await js('location.hash'),'#mio');
  await open(clock);
  await click('.article-toc',true);
  await shot('mobile-toc');
  await key('Escape','Escape',27);
  await delay(100);
  assert.ok(await js("document.activeElement.matches('.article-toc')"));
  await click('.article-toc',true);
  await click('#ether-toc a',true);
  await delay(800);
  assert.ok(await js("document.activeElement.id === '修钟表的人' && decodeURIComponent(location.hash) === '#修钟表的人' && document.activeElement.getBoundingClientRect().top < 180"));
  await open(clock + '#%E4%BF%AE%E9%92%9F%E8%A1%A8%E7%9A%84%E4%BA%BA');
  assert.ok(await js("document.getElementById('修钟表的人').getBoundingClientRect().top < innerHeight"));
  for (const route of ['/archives/','/categories/','/tags/','/about/','/literature/']) await open(route);
  if (option === '--literature' || option === '--published-literature') {
    const localReading = option === '--literature';
    const readingRoot = localReading ? '/__reading/' : '/literature/';
    await js("window.scrollBy({top:document.querySelector('.library-intro').getBoundingClientRect().top - 90,behavior:'instant'})");
    await shot('mobile-reading-shelf');
    for (const [id,count,start] of [['fletri',37,'opening'],['sins',8,'01'],['permit',5,'01']]) {
      const work = readingRoot + id + '/';
      const card = `.book[data-work="${id}"]`;
      assert.equal(await js(`document.querySelector('${card} .book-status').textContent`),
        id === 'fletri' ? '35 章及 2 篇题记' : count + ' 章');
      await click(card + ' .reading-primary',true);
      await ready(work + start + '/');
      assert.equal(await js("document.querySelector('.chapter-links [aria-disabled=true]').textContent"),'上一章');
      await click('.chapter-links a:not([rel])',true);
      await ready(work);
      await click('.post .body a[href="/literature/"]',true);
      await ready('/literature/');
      await click(card + ' .reading-link',true);
      await ready(work);
      const links = await js("[...document.querySelectorAll('.work-chapters a')].map(a=>[a.pathname,a.textContent])");
      assert.equal(links.length,count);
      if (id === 'fletri') {
        assert.deepEqual(links.map(([url])=>url.split('/').at(-2)),
          ['opening',...Array.from({length:35},(_,i)=>String(i).padStart(2,'0')),'closing']);
        await shot('mobile-reading-contents');
      }
      await click('.work-chapters a',true);
      await ready(work + start + '/');
      assert.ok(await js("document.querySelector('.post .body h1, .post .body h2')"));
      assert.equal(await js("document.querySelector('.chapter-links [aria-disabled=true]').textContent"),'上一章');
      await click('.chapter-links a[rel=next]',true);
      await ready(links[1][0]);
      await click('.article-toc',true);
      assert.equal(await js("document.querySelectorAll('#ether-work-toc a').length"),count);
      assert.equal(await js("document.querySelector('#ether-work-toc [aria-current=page]').pathname"),links[1][0]);
      if (id === 'fletri') await shot('mobile-work-toc');
      await key('Escape','Escape',27);
      assert.ok(await js("document.activeElement.matches('.article-toc')"));
      if (id === 'fletri') {
        await js("document.querySelector('.post .body h2').scrollIntoView({behavior:'instant'})");
        await shot('mobile-reading-chapter');
        await js("document.querySelector('.chapter-links').scrollIntoView({behavior:'instant',block:'center'})");
        await shot('mobile-reading-chapter-nav');
      }
      await click('.chapter-links a[rel=prev]',true);
      await ready(links[0][0]);
      await click('.chapter-links a:not([rel])',true);
      await ready(work);
      await click('.work-chapters li:last-child a',true);
      await ready(links.at(-1)[0]);
      assert.equal(await js("document.querySelector('.chapter-links [aria-disabled=true]').textContent"),'下一章');
      await click('.article-toc',true);
      await click('#ether-work-toc .work-chapters li:first-child a',true);
      await ready(links[0][0]);
      await click('.post .body a[href="/literature/"]',true);
      await ready('/literature/');
    }
    await size(1440,900);
    await open(readingRoot + 'fletri/02/');
    await chooseTheme('dark');
    assert.equal(await js("document.querySelectorAll('#sidebar .work-sidebar a').length"),37);
    assert.equal(await js("document.querySelector('#sidebar [aria-current=page]').pathname"),readingRoot + 'fletri/02/');
    await shot('desktop-work-toc-nuit');
    await click('#sidebar .work-sidebar a[href="' + readingRoot + 'fletri/03/"]');
    await ready(readingRoot + 'fletri/03/');
    await open('/literature/');
    assert.equal(await js("getComputedStyle(document.querySelector('.library-intro')).textAlign"),'center');
    await js("window.scrollBy({top:document.querySelector('.library-intro').getBoundingClientRect().top - 90,behavior:'instant'})");
    await shot('desktop-reading-shelf-nuit');
  }
  await verifyScrollBottom('/archives/',1440,900);
  await verifyScrollBottom('/literature/',390,844,true);
  if (option === '--published-literature') await verifyScrollBottom('/literature/fletri/opening/',1440,900);
  console.log('Routes, search, saved theme, scroll boundaries, mobile width and screenshots passed.');
  console.log('Browser errors:',JSON.stringify([...new Set(errors)]));
  if (optionalAssets.length) console.log('Unavailable optional ShokaX icon fonts:', JSON.stringify([...new Set(optionalAssets)]));
  if(errors.length)process.exitCode=1;
} finally {socket.close()}

