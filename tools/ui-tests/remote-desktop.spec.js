const { test, expect } = require('@playwright/test');
async function setup(page, share = true, control = true, language = 'en', allowVirtualMonitor = false) {
  await page.addInitScript(({ share, control, language, allowVirtualMonitor }) => {
    localStorage.setItem('pb-demo-config', JSON.stringify({ night: { enabled: false }, rules: [], display: { idleReturnSec: 0, language },
      pages: [{ id: 'remote', title: 'Remote desktop', widgets: [{ id: 'desktop', type: 'remote-desktop', x: 0, y: 0, w: 12, h: 6, options: { share, control, allowVirtualMonitor } }] }, { id: 'other', title: 'Other page', widgets: [] }] }));
  }, { share, control, language, allowVirtualMonitor });
  await page.goto('/panel/');
  await page.evaluate(() => {
    window.desktopRequests = [];
    const previous = window.fetch;
    window.fetch = (url, init) => {
      if (String(url).includes('/desktop/')) window.desktopRequests.push({ url: String(url), init: { method: init?.method, body: init?.body, headers: init?.headers } });
      return previous(url, init);
    };
  });
  const box = page.locator('.remote-desktop');
  if (share) await expect(box.locator('.rd-display option')).toHaveCount(1);
  return box;
}
async function start(page, control = true) {
  const box = await setup(page, true, control);
  await box.getByRole('button', { name: 'Start desktop view', exact: true }).click();
  await expect.poll(() => box.locator('.rd-image').evaluate(image => image.naturalWidth)).toBe(1280);
  return box;
}
async function selectInput(box, value) {
  await box.getByRole('button', { name: 'Viewer settings', exact: true }).click();
  await box.getByRole('combobox', { name: 'Input mode' }).selectOption(value);
}
const inputs = page => page.evaluate(() => window.desktopRequests.filter(r => r.url.includes('/input')).map(r => JSON.parse(r.init.body)));
async function touches(page, context, box) {
  const client = await context.newCDPSession(page);
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const rect = await box.locator('.rd-stage').boundingBox();
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2,
    send: (type, points) => client.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id,x,y]) => ({ id,x,y })) }) };
}

test('one connection opens an immersive canvas with only a compact dock', async ({ page }) => {
  const box = await setup(page);
  expect(await page.evaluate(() => window.desktopRequests.filter(r => r.url.includes('/frame')).length)).toBe(0);
  await box.getByRole('button', { name: 'Start desktop view', exact: true }).click();
  await expect(box).toHaveClass(/rd-expanded/);
  await expect(box.locator('.rd-settings')).toBeHidden();
  await expect(box.locator('.rd-keyboard')).toBeHidden();
  expect(await box.locator('button:visible').count()).toBe(4);
  const rect = await box.locator('.rd-stage').boundingBox();
  expect(rect.width).toBe(780); expect(rect.height).toBe(360);
  await box.getByRole('button', { name: 'Stop desktop view', exact: true }).click();
  await expect(box).not.toHaveClass(/rd-expanded/);
  await expect(box.locator('.rd-image')).not.toHaveAttribute('src', /blob:/);
  const count = await page.evaluate(() => window.desktopRequests.filter(r => r.url.includes('/frame')).length);
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => window.desktopRequests.filter(r => r.url.includes('/frame')).length)).toBe(count);
});

test('keyboard needs control and sends Unicode privately', async ({ page }) => {
  const box = await start(page);
  await expect(box.getByRole('button', { name: 'Remote keyboard', exact: true })).toBeDisabled();
  await selectInput(box, 'touch');
  await box.getByRole('button', { name: 'Remote keyboard', exact: true }).click();
  await box.getByRole('textbox').fill('Español áéíóú');
  await box.getByRole('button', { name: 'Send text', exact: true }).click();
  await expect(box.getByRole('textbox')).toHaveValue('');
  const request = await page.evaluate(() => window.desktopRequests.find(r => r.url.includes('/input')));
  expect(JSON.parse(request.init.body)).toMatchObject({ action: 'text', text: 'Español áéíóú' });
  expect(Buffer.from(request.init.headers['X-PhoneBox-Desktop-Input'], 'base64').toString('utf8')).toBe(request.init.body);
  expect(request.url).not.toContain('Espa');
});

test('sharing and input permissions remain separate', async ({ page }) => {
  const box = await start(page, false);
  await expect(box.locator('.rd-input-mode option[value="touch"]')).toBeDisabled();
  await expect(box.getByRole('button', { name: 'Remote keyboard', exact: true })).toBeDisabled();
  expect(await inputs(page)).toHaveLength(0);
});

test('disabled sharing does not capture', async ({ page }) => {
  const box = await setup(page, false, false);
  await expect(box.locator('.rd-note')).toContainText('Enable desktop sharing');
  await box.getByRole('button', { name: 'Start desktop view', exact: true }).click();
  expect(await page.evaluate(() => window.desktopRequests.filter(r => /\/(frame|input)/.test(r.url)).length)).toBe(0);
});

test('direct touch pinches and pans without clicks, then taps and drags accurately', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const box = await start(page);
  await selectInput(box, 'touch');
  const {x,y,send} = await touches(page, context, box);
  await send('touchStart', [[1,x-35,y],[2,x+35,y]]);
  await send('touchMove', [[1,x-70,y],[2,x+70,y]]); await send('touchEnd', []);
  await expect(box.locator('.rd-zoom-label')).toHaveText('200%');
  const before = await box.locator('.rd-image').boundingBox();
  await send('touchStart', [[1,x-35,y],[2,x+35,y]]);
  await send('touchMove', [[1,x+5,y],[2,x+75,y]]); await send('touchEnd', []);
  expect((await box.locator('.rd-image').boundingBox()).x).toBeGreaterThan(before.x+25);
  expect(await inputs(page)).toHaveLength(0);
  const image = await box.locator('.rd-image').boundingBox();
  await send('touchStart', [[1,x,y]]); await send('touchEnd', []);
  await expect.poll(async () => (await inputs(page)).length).toBe(1);
  expect((await inputs(page))[0].x).toBeCloseTo((x-image.x)/image.width,2);
  await send('touchStart', [[1,x-20,y]]); await page.waitForTimeout(400); await send('touchMove', [[1,x+30,y+20]]); await send('touchEnd', []);
  await expect.poll(async () => (await inputs(page)).length).toBe(2);
  expect((await inputs(page))[1].action).toBe('drag');
  expect(await box.evaluate(el => el.getBoundingClientRect().x)).toBe(0);
});

test('direct touch swipes scroll the touched window while the finger is down without clicks or canvas pan', async ({ page, context }) => {
  const box = await start(page); await selectInput(box, 'touch');
  const {x,y,send} = await touches(page,context,box);
  const before = await box.locator('.rd-image').boundingBox();
  await send('touchStart',[[1,x,y]]);
  await send('touchMove',[[1,x,y-55]]);
  await expect.poll(async () => (await inputs(page)).filter(v => v.action==='scroll').length).toBe(1);
  expect((await inputs(page)).slice(0,2)).toMatchObject([{action:'move',x:.5,y:.5},{action:'scroll',delta:2}]);
  await send('touchMove',[[1,x,y+20]]);
  await send('touchEnd',[]);
  await expect.poll(async () => (await inputs(page)).filter(v => v.action==='scroll').length).toBe(2);
  expect((await inputs(page)).at(-1)).toMatchObject({action:'scroll',delta:-2});
  expect((await inputs(page)).every(v => ['move','scroll'].includes(v.action))).toBe(true);
  expect(await box.locator('.rd-image').boundingBox()).toEqual(before);
});

test('touchpad moves a relative cursor without dragging the laptop until double tap and hold', async ({ page, context }) => {
  const box = await start(page);
  await selectInput(box, 'trackpad');
  const {x,y,send} = await touches(page, context, box);
  await send('touchStart', [[1,x,y]]); await send('touchMove', [[1,x+70,y+20]]); await send('touchEnd', []);
  await expect.poll(async () => (await inputs(page)).length).toBeGreaterThan(0);
  expect((await inputs(page)).every(value => value.action==='move')).toBe(true);
  const last = (await inputs(page)).slice(-1)[0]; expect(last.x).toBeGreaterThan(.5);
  await send('touchStart', [[1,x-100,y]]); await send('touchEnd', []);
  await expect.poll(async () => (await inputs(page)).some(value => value.action==='click')).toBe(true);
  const click = (await inputs(page)).find(value=>value.action==='click');
  expect(click.x).toBeCloseTo(last.x,2);
  await send('touchStart', [[1,x,y]]); await send('touchMove', [[1,x+30,y+20]]); await send('touchEnd', []);
  await expect.poll(async () => (await inputs(page)).some(value => value.action==='drag')).toBe(true);
});

test('two-finger touchpad scroll does not pan or click', async ({ page, context }) => {
  const box = await start(page); await selectInput(box, 'trackpad');
  const {x,y,send}=await touches(page,context,box);
  await send('touchStart',[[1,x-30,y],[2,x+30,y]]); await send('touchMove',[[1,x-30,y-40],[2,x+30,y-40]]); await send('touchEnd',[]);
  await expect.poll(async ()=>(await inputs(page)).length).toBe(1);
  expect((await inputs(page))[0]).toMatchObject({action:'scroll',delta:2});
});

test('long press and cancellation are safe', async ({ page, context }) => {
  const box = await start(page); await selectInput(box, 'touch');
  const {x,y,send}=await touches(page,context,box);
  await send('touchStart',[[1,x,y]]); await page.waitForTimeout(600); await send('touchEnd',[]);
  await expect.poll(async ()=>(await inputs(page)).length).toBe(1);
  expect((await inputs(page))[0].action).toBe('rightclick');
  await send('touchStart',[[1,x,y]]); await send('touchCancel',[]);
  expect(await inputs(page)).toHaveLength(1);
});

test('settings retain scaling but never offer the unstable virtual display', async ({ page }) => {
  const box = await start(page);
  await box.getByRole('button',{name:'Viewer settings',exact:true}).click();
  await box.getByRole('combobox',{name:'Canvas scaling'}).selectOption('native');
  expect((await box.locator('.rd-image').boundingBox()).width).toBeCloseTo(1920,0);
  await box.getByRole('slider',{name:'Canvas zoom'}).fill('125');
  await expect(box.locator('.rd-zoom-label')).toHaveText('125%');
  await expect(box.getByRole('slider',{name:'Canvas zoom'})).toHaveValue('125');
  expect(await box.getByRole('button',{name:'Extend desktop',exact:true}).count()).toBe(0);
  await box.getByRole('button',{name:'Close settings',exact:true}).click();
  await page.keyboard.press('Escape'); await expect(box).not.toHaveClass(/rd-expanded/);
});

for (const viewport of [{width:820,height:360},{width:390,height:844}]) test(`canvas occupies the whole viewport at ${viewport.width}x${viewport.height}`,async ({page})=>{
  await page.setViewportSize(viewport); const box=await start(page);
  const stage=await box.locator('.rd-stage').boundingBox(); expect(stage.width).toBe(viewport.width);expect(stage.height).toBe(viewport.height);
  const dock=await box.locator('.rd-dock').boundingBox();expect(dock.x).toBeGreaterThan(viewport.width-70);expect(dock.width).toBeLessThanOrEqual(56);expect(dock.y+dock.height).toBeLessThan(viewport.height);
  await expect(box.getByRole('combobox')).toHaveCount(0);
  await page.screenshot({path:`/tmp/phonebox-sidebar-${viewport.width}.png`});
  await box.getByRole('button',{name:'Viewer settings',exact:true}).click();
  await expect(box.getByRole('combobox',{name:'Input mode'})).toBeVisible();
  await expect(box.getByRole('combobox',{name:'Monitor mode'})).toBeVisible();
  const panel=await box.locator('.rd-settings').boundingBox();expect(panel.x).toBeGreaterThanOrEqual(0);expect(panel.x+panel.width).toBeLessThanOrEqual(dock.x);expect(panel.y+panel.height).toBeLessThanOrEqual(viewport.height);
  await page.screenshot({path:`/tmp/phonebox-sidebar-settings-${viewport.width}.png`});
});

test('Spanish viewer uses clear input modes',async ({page})=>{
  const box=await setup(page,true,true,'es');await box.getByRole('button',{name:'Conectar',exact:true}).click();
  await box.locator('.rd-dock button').first().click();
  await expect(box.getByRole('combobox',{name:'Modo de control'})).toBeVisible();
  await expect(box.locator('.rd-input-mode option[value="touch"]')).toHaveText('Táctil');
});

test('resizing for the phone keyboard or rotation keeps the session and entered text',async ({page})=>{
  const box=await start(page); await selectInput(box, 'touch');
  await box.getByRole('button',{name:'Remote keyboard',exact:true}).click();
  await box.getByRole('textbox').fill('Keep this text');
  await page.setViewportSize({width:780,height:230});
  await expect(box).toHaveClass(/rd-connected/);
  await expect(box.getByRole('textbox')).toHaveValue('Keep this text');
  await page.setViewportSize({width:390,height:844});
  await expect(box).toHaveClass(/rd-connected/);
  await expect(box.getByRole('textbox')).toHaveValue('Keep this text');
});

test('continuous VP8 video decodes through the paired fetch path and stops cleanly',async ({page})=>{
  const fs=require('fs'),path=require('path');
  const base64=fs.readFileSync(path.join(__dirname,'fixtures/desktop-vp8.webm')).toString('base64');
  const box=await setup(page);
  await page.evaluate(({base64})=>{
    const previous=window.fetch;const data=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
    window.fetch=async (url,init)=>{
      if(String(url).includes('/desktop/status'))return new Response(JSON.stringify({supported:true,canControl:true,videoAvailable:true,screens:[{id:'Demo display',width:1920,height:1080,x:0,y:0}]}),{headers:{'Content-Type':'application/json'}});
      if(String(url).includes('/desktop/stream')){
        window.videoSignal=init.signal;let offset=0,stopped=false;
        return new Response(new ReadableStream({start(controller){
          init.signal.addEventListener('abort',()=>{stopped=true;try{controller.close();}catch(_){}});
          const pump=()=>{if(stopped)return;if(offset<data.length){const end=Math.min(offset+8192,data.length);controller.enqueue(data.slice(offset,end));offset=end;setTimeout(pump,40);}};pump();
        },cancel(){stopped=true;}}),{headers:{'Content-Type':'video/webm'}});
      }
      return previous(url,init);
    };
  },{base64});
  await box.getByRole('button',{name:'Start desktop view',exact:true}).click();
  await box.getByRole('button',{name:'Viewer settings',exact:true}).click();
  await box.getByRole('button',{name:'Refresh displays',exact:true}).click();
  await box.getByRole('combobox',{name:'Display transmission'}).selectOption('snapshots');
  await box.getByRole('combobox',{name:'Display transmission'}).selectOption('video');
  await expect.poll(()=>box.locator('video').evaluate(v=>v.videoWidth)).toBe(640);
  await expect(box.locator('video')).toBeVisible();
  await expect.poll(()=>box.locator('video').evaluate(v=>v.currentTime)).toBeGreaterThan(0);
  await box.getByRole('button',{name:'Close settings',exact:true}).click();
  await box.getByRole('button',{name:'Stop desktop view',exact:true}).click();
  expect(await page.evaluate(()=>window.videoSignal.aborted)).toBe(true);
  await expect(box.locator('video')).not.toHaveAttribute('src',/blob:/);
});


test('extended sessions bind media and input to their capability and new geometry generation',async ({page})=>{
  const box=await setup(page,true,true,'en',true);
  await box.getByRole('button', { name: 'Viewer settings', exact: true }).click();
  await box.getByRole('combobox', { name: 'Monitor mode' }).selectOption('extend');
  await box.getByRole('button', { name: 'Close settings', exact: true }).click();
  await box.getByRole('button',{name:'Start desktop view',exact:true}).click();
  await expect.poll(()=>box.locator('.rd-image').evaluate(i=>i.naturalWidth)).toBe(1280);
  const messages=()=>page.evaluate(()=>window.desktopRequests.filter(r=>r.url.includes('/session')).map(r=>({body:JSON.parse(r.init.body),headers:r.init.headers})));
  expect((await messages())[0].body).toMatchObject({operation:'open',mode:'extend',width:1280,height:720,refreshHz:60});
  const media=await page.evaluate(()=>window.desktopRequests.find(r=>r.url.includes('/frame')));
  expect(media.url).toContain('generation=1');expect(media.url).toContain('screen=Demo%20virtual');
  expect(media.init.headers['X-PhoneBox-Session']).toHaveLength(64);
  expect(media.url).not.toContain('a'.repeat(64));
  await selectInput(box, 'touch');
  const rect=await box.locator('.rd-stage').boundingBox();await page.mouse.click(rect.x+rect.width/2,rect.y+rect.height/2);
  await expect.poll(async()=>(await inputs(page)).length).toBe(1);
  expect((await inputs(page))[0]).toMatchObject({generation:1,seq:1,screen:'Demo virtual'});
  await box.getByRole('button',{name:'Viewer settings',exact:true}).click();
  await box.getByRole('combobox',{name:'Monitor resolution'}).selectOption('1920x1080');
  await box.getByRole('button',{name:'Apply monitor settings',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.desktopRequests.some(r=>r.url.includes('/frame')&&r.url.includes('generation=2')))).toBe(true);
  expect((await messages()).find(m=>m.body.operation==='configure').body).toMatchObject({generation:1,width:1920,height:1080});
  await box.getByRole('button',{name:'Close settings',exact:true}).click();
  await box.getByRole('button',{name:'Stop desktop view',exact:true}).click();
  await expect.poll(async()=>(await messages()).some(m=>m.body.operation==='close')).toBe(true);
});

test('monitor mode remains selectable while mirroring and closes the previous session before extending',async ({page})=>{
  const box=await setup(page,true,true,'en',true);
  await box.getByRole('button',{name:'Start desktop view',exact:true}).click();
  await expect(box).toHaveClass(/rd-connected/);
  await box.getByRole('button',{name:'Viewer settings',exact:true}).click();
  await expect(box.getByRole('combobox',{name:'Monitor mode'})).toBeEnabled();
  await box.getByRole('combobox',{name:'Monitor mode'}).selectOption('extend');
  await expect(box).not.toHaveClass(/rd-connected/);
  await expect(box.locator('.rd-note')).toContainText('Press Connect');
  await box.getByRole('button',{name:'Start desktop view',exact:true}).click();
  await expect(box).toHaveClass(/rd-connected/);
  const messages=await page.evaluate(()=>window.desktopRequests.filter(r=>r.url.includes('/session')).map(r=>JSON.parse(r.init.body)));
  const close=messages.findIndex(m=>m.operation==='close');
  const extend=messages.findIndex(m=>m.operation==='open'&&m.mode==='extend');
  expect(close).toBeGreaterThanOrEqual(0);expect(extend).toBeGreaterThan(close);
  await expect.poll(()=>page.evaluate(()=>window.desktopRequests.some(r=>r.url.includes('/frame')&&r.url.includes('Demo%20virtual')))).toBe(true);
  await box.getByRole('button',{name:'Viewer settings',exact:true}).click();
  await box.getByRole('combobox',{name:'Monitor mode'}).selectOption('mirror');
  await box.getByRole('button',{name:'Start desktop view',exact:true}).click();
  await expect(box).toHaveClass(/rd-connected/);
  await box.getByRole('button',{name:'Viewer settings',exact:true}).click();
  await expect(box.getByRole('combobox',{name:'Monitor mode'})).toBeEnabled();
});

test('failed extension never silently captures the primary monitor',async ({page})=>{
  const box=await setup(page,true,true,'en',true);
  await page.evaluate(()=>{const previous=window.fetch;window.fetch=(url,init)=>String(url).includes('/desktop/session')?Promise.resolve(new Response(JSON.stringify({error:'monitor_backend_unavailable'}),{status:409,headers:{'Content-Type':'application/json'}})):previous(url,init);});
  await box.getByRole('button', { name: 'Viewer settings', exact: true }).click();
  await box.getByRole('combobox', { name: 'Monitor mode' }).selectOption('extend');
  await box.getByRole('button', { name: 'Close settings', exact: true }).click();
  await box.getByRole('button',{name:'Start desktop view',exact:true}).click();
  await expect(box.locator('.rd-note')).toContainText('backend is unavailable');
  expect(await page.evaluate(()=>window.desktopRequests.filter(r=>/\/(frame|stream)/.test(r.url)).length)).toBe(0);
  await expect(box).not.toHaveClass(/rd-connected/);
});

test('leaving the viewer closes the monitor lease',async ({page})=>{
  const box=await start(page);await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'2 · Other page',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.desktopRequests.some(r=>r.url.includes('/session')&&JSON.parse(r.init.body).operation==='close'))).toBe(true);
  await expect(box).not.toHaveClass(/rd-connected/);
});

test('direct touch shows a local pointer and labels the active snapshot transport',async({page})=>{
  const box=await start(page);await selectInput(box,'touch');
  await expect(box.locator('.rd-cursor')).toBeVisible();
  await box.getByRole('button',{name:'Viewer settings',exact:true}).click();
  await expect(box.locator('.rd-stream-status')).toContainText('Snapshots');
  await expect(box.getByRole('combobox',{name:'Display transmission'})).toBeVisible();
  await expect(box.getByRole('combobox',{name:'Image quality'})).toHaveValue('balanced');
});

test('a transient video failure retries without reconnecting the desktop session',async({page})=>{
  const fs=require('fs'),path=require('path');
  const base64=fs.readFileSync(path.join(__dirname,'fixtures/desktop-vp8.webm')).toString('base64');
  const box=await setup(page);
  await page.evaluate(({base64})=>{
    const previous=window.fetch;window.videoAttempts=0;
    const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
    window.fetch=async(url,init)=>{
      if(String(url).includes('/desktop/status'))return new Response(JSON.stringify({supported:true,canControl:true,videoAvailable:true,screens:[{id:'Demo display',width:1920,height:1080,x:0,y:0}]}),{headers:{'Content-Type':'application/json'}});
      if(String(url).includes('/desktop/stream')){
        if(++window.videoAttempts===1)return new Response('',{status:503});
        return new Response(new ReadableStream({start(controller){controller.enqueue(bytes);init.signal.addEventListener('abort',()=>{try{controller.close();}catch(_){}});}}),{headers:{'Content-Type':'video/webm'}});
      }
      return previous(url,init);
    };
  },{base64});
  await box.getByRole('button',{name:'Start desktop view',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.videoAttempts)).toBe(1);
  await expect(box.locator('.rd-stream-status')).toContainText('fallback');
  await expect.poll(()=>box.locator('video').evaluate(v=>v.videoWidth),{timeout:10000}).toBe(640);
  expect(await page.evaluate(()=>window.videoAttempts)).toBe(2);
  await expect(box).toHaveClass(/rd-connected/);
  await box.getByRole('button',{name:'Stop desktop view',exact:true}).click();
});

test('automatic video selects H264 NVENC when the host has verified the encoder',async({page})=>{
  const box=await setup(page);
  await page.evaluate(()=>{
    const previous=window.fetch;
    window.fetch=async(url,init)=>{
      if(String(url).includes('/desktop/status'))return new Response(JSON.stringify({supported:true,canControl:true,h264Available:true,nvencAvailable:true,videoAvailable:true,screens:[{id:'Demo display',width:1920,height:1080,x:0,y:0}]}),{headers:{'Content-Type':'application/json'}});
      if(String(url).includes('/desktop/stream')){window.firstAutomaticStream ||= String(url);return new Response('',{status:503});}
      return previous(url,init);
    };
  });
  await box.getByRole('button',{name:'Start desktop view',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.firstAutomaticStream?.includes('codec=h264')&&window.firstAutomaticStream?.includes('encoder=nvenc'))).toBe(true);
  await box.getByRole('button',{name:'Stop desktop view',exact:true}).click();
});

test('a silent video connection times out and recovers instead of freezing forever',async({page})=>{
  const fs=require('fs'),path=require('path');
  const base64=fs.readFileSync(path.join(__dirname,'fixtures/desktop-vp8.webm')).toString('base64');
  const box=await setup(page);
  await page.evaluate(({base64})=>{
    const previous=window.fetch;window.stalledAttempts=0;window.stalledCancelled=false;
    const data=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
    window.fetch=async(url,init)=>{
      if(String(url).includes('/desktop/status'))return new Response(JSON.stringify({supported:true,canControl:true,videoAvailable:true,screens:[{id:'Demo display',width:1920,height:1080,x:0,y:0}]}),{headers:{'Content-Type':'application/json'}});
      if(String(url).includes('/desktop/stream')){
        const attempt=++window.stalledAttempts;
        return new Response(new ReadableStream({start(controller){if(attempt>1)controller.enqueue(data);init.signal.addEventListener('abort',()=>{try{controller.close();}catch(_){}});},cancel(){if(attempt===1)window.stalledCancelled=true;}}),{headers:{'Content-Type':'video/webm'}});
      }
      return previous(url,init);
    };
  },{base64});
  await box.getByRole('button',{name:'Start desktop view',exact:true}).click();
  await expect.poll(()=>box.locator('video').evaluate(v=>v.videoWidth),{timeout:15000}).toBe(640);
  expect(await page.evaluate(()=>window.stalledCancelled)).toBe(true);
  await expect(box).toHaveClass(/rd-connected/);
  await box.getByRole('button',{name:'Stop desktop view',exact:true}).click();
});
