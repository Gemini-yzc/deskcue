// Developer-only smoke check: launches an isolated instance and inspects its own local page over CDP.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const executable = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root, 'node_modules/electron/dist/electron.exe');
const packaged = Boolean(process.argv[2]);
const label = packaged ? 'packaged' : 'source';
const portableDefault = process.argv.includes('--portable-default');
const base = path.join(root, 'tmp', `smoke-${label}-${Date.now()}`);
const directory = portableDefault ? path.join(base, 'data') : base;
fs.mkdirSync(directory, { recursive: true });
const launchExecutable = portableDefault ? path.join(base, 'DeskCue.exe') : executable;
if (portableDefault) fs.copyFileSync(executable, launchExecutable);
const { validateTask } = require('../src/domain');
const { DEFAULT_ZONE, wallTime, dateKey, moveDay, wallInstant, weekday } = require('../src/time-zone');
const now = new Date();
const yesterday = new Date(now.getTime() - 86400000);
const today = dateKey(now, DEFAULT_ZONE);
const twoWeeksAgo = new Date(wallInstant(`${moveDay(today, -14)}T12:00`, DEFAULT_ZONE));
const weeklyTitle = '验证每周检查';
const weekly = validateTask({
  title: weeklyTitle, category: 'daily', frequency: 'weekly', weekday: weekday(today), priority: 1,
  reminderMode: 'relative', dailyTime: '00:00',
}, null, twoWeeksAgo, DEFAULT_ZONE);
const weeklyRow = `.task[data-id="${weekly.id}"]`;
const weeklyNotice = `.miss-notice[data-id="${weekly.id}"]`;
const initial = [
  validateTask({ title: '检查上线后的异常日志', category: 'daily', priority: 0, reminderMode: 'relative', dailyTime: '00:00', description: '每日确认，次日恢复' }),
  validateTask({ title: '完成方案中的成本测算', category: 'action', priority: 0, reminderMode: 'absolute', reminderAt: wallTime(yesterday, DEFAULT_ZONE), dueAt: wallTime(now.getTime() + 86400000, DEFAULT_ZONE), description: '核对人力投入与执行周期' }),
  validateTask({ title: '等待供应商返回报价', category: 'waiting', priority: 1, reminderMode: 'off', waitingFor: '供应商对接人' }),
  weekly,
];
const crypto = require('node:crypto');
const imageBytes = fs.readFileSync(path.join(root, 'build', 'icon.png'));
const imageId = crypto.createHash('sha256').update(imageBytes).digest('hex');
fs.mkdirSync(path.join(directory, 'backgrounds'), { recursive: true });
fs.writeFileSync(path.join(directory, 'backgrounds', `${imageId}.png`), imageBytes);
const imageFixture = { id: imageId, file: `${imageId}.png`, name: '虚构测试背景.png', addedAt: now.toISOString() };
const webpBytes = Buffer.from('UklGRjAAAABXRUJQVlA4ICQAAABwAQCdASoCAAIAAUAmJZQCdAFAAAD++HyutJpJuYwmkjsAAAA=', 'base64');
const webpId = crypto.createHash('sha256').update(webpBytes).digest('hex');
const webpFixture = { id: webpId, file: `${webpId}.webp`, name: '虚构测试背景.webp', addedAt: now.toISOString() };
fs.writeFileSync(path.join(directory, 'backgrounds', webpFixture.file), webpBytes);
fs.writeFileSync(path.join(directory, 'tasks.json'), JSON.stringify({
  version: 2, tasks: initial, settings: {
    mode: 'normal', compact: false, backgrounds: [imageFixture, webpFixture], backgroundId: null,
    timeZone: DEFAULT_ZONE, effectiveTimeZone: DEFAULT_ZONE,
  },
}));
const port = 19300 + Math.floor(Math.random() * 500);
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
let child;
let ws;
let sequence = 0;
const requests = new Map();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { requests.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
    requests.set(id, { resolve: result => { clearTimeout(timer); resolve(result); }, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function checkClock(zone) {
  const clock = await evaluate(`(() => {
    const time = document.querySelector('#zone-clock-time');
    return { instant: time.dateTime, text: time.textContent };
  })()`);
  const wall = wallTime(clock.instant, zone);
  const date = wall.slice(0, 10).split('-').map(Number);
  assert.equal(clock.text, `${date[0]}年${date[1]}月${date[2]}日 ${wall.slice(11, 16)}`);
}
function inspectWindowFrame() {
  return JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-File',
    path.join(root, 'scripts/check-desktop-frame.ps1'), '-ProcessId', String(child.pid)],
  { encoding: 'utf8', windowsHide: true }));
}
function checkDesktopFrame() {
  const frame = inspectWindowFrame();
  assert.equal(frame.Child, true);
  assert.equal(frame.Region, 2);
  assert.ok(frame.RegionLeft >= frame.Left && frame.RegionLeft - frame.Left <= 4, JSON.stringify(frame));
  assert.ok(frame.RegionTop >= frame.Top && frame.RegionTop - frame.Top <= 4, JSON.stringify(frame));
  assert.ok(frame.RegionRight <= frame.ClientRight && frame.ClientRight - frame.RegionRight <= 4, JSON.stringify(frame));
  assert.ok(frame.RegionBottom <= frame.ClientBottom && frame.ClientBottom - frame.RegionBottom <= 4, JSON.stringify(frame));
}
async function launch() {
  const log = fs.openSync(path.join(directory, 'process.log'), 'a');
  const args = [...(!packaged ? [root] : []), ...(!portableDefault ? [`--data-dir=${directory}`] : []), '--no-auto-start', `--remote-debugging-port=${port}`];
  child = spawn(launchExecutable, args, { env, windowsHide: true, stdio: ['ignore', log, log] });
  fs.closeSync(log);
  let target;
  for (let tries = 0; tries < 120; tries++) {
    try { const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); target = targets.find(item => item.type === 'page' && item.url.endsWith('/src/app.html')); if (target) break; } catch {}
    await sleep(500);
  }
  assert.ok(target, `Application page missing. Logs: ${directory}`);
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data); const request = requests.get(message.id);
    if (request) { requests.delete(message.id); message.error ? request.reject(new Error(message.error.message)) : request.resolve(message.result); }
  });
  for (let tries = 0; tries < 50; tries++) {
    if (await evaluate('!!document.querySelector(".task")')) return;
    await sleep(200);
  }
  assert.fail(`Application did not render the test tasks. Logs: ${directory}`);
}
function stop() {
  if (ws) { ws.close(); ws = null; }
  if (child?.pid) { try { execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch {} }
  child = null;
}
async function waitForDialog(open = false, selector = '#editor') {
  for (let tries = 0; tries < 60; tries++) {
    if (await evaluate(`document.querySelector(${JSON.stringify(selector)}).open`) === open) return;
    await sleep(200);
  }
  assert.fail(`${selector} did not ${open ? 'open' : 'close'}`);
}
async function waitForDesktopPanel(selector) {
  await waitForDialog(false, selector);
  for (let tries = 0; tries < 12; tries++) {
    if (inspectWindowFrame().Child) return;
    await sleep(200);
  }
  assert.fail('Closing the editor should reattach the desktop panel');
}
async function run() {
  await launch();
  assert.deepEqual(await evaluate('Array.from(document.querySelectorAll(".group-head")).map(el=>el.textContent.match(/定期关注|本人推进|等待外部/)[0])'), ['定期关注', '本人推进', '等待外部']);
  assert.equal(await evaluate('document.querySelectorAll(".reminding").length'), 3);
  assert.equal(await evaluate(`document.querySelector('${weeklyNotice} summary').textContent.includes('2 次未完成')`), true);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  assert.equal(await evaluate('document.querySelector(".brand").textContent.trim()'), 'DeskCue');
  await checkClock(DEFAULT_ZONE);
  assert.equal(await evaluate(`document.querySelector('footer #time-zone').textContent === '修改时区' &&
    document.querySelector('.zone-clock').getBoundingClientRect().bottom <= document.querySelector('#summary').getBoundingClientRect().top`), true);
  assert.equal(await evaluate('document.querySelector("#project").textContent.includes("GitHub")'), true);
  const layout = await evaluate(`Array.from(document.querySelectorAll('.task')).map(row=>({height:row.getBoundingClientRect().height,mainRight:row.querySelector('.task-main').getBoundingClientRect().right,sideLeft:row.querySelector('.task-side').getBoundingClientRect().left}))`);
  assert.ok(layout.every(row => row.height <= 36 && row.sideLeft > row.mainRight), 'Expected single-line task rows');
  assert.equal(await evaluate('document.querySelector(".daily-help").textContent.includes("完成本次")'), true);
  assert.equal(await evaluate('document.querySelectorAll("[data-action=up],[data-action=down]").length'), 0);
  await evaluate('document.querySelector(".task-menu summary").click()');
  assert.equal(await evaluate('document.querySelector(".task-menu").open'), true);
  await evaluate('document.querySelector(".brand").click()');
  assert.equal(await evaluate('document.querySelector(".task-menu").open'), false);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 820, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  assert.equal(await evaluate('Array.from(document.querySelectorAll(".time-cell")).every(el=>el.scrollWidth<=el.clientWidth)'), true);
  await cdp('Emulation.clearDeviceMetricsOverride');
  await sleep(200);
  const viewport = await evaluate('({width:innerWidth,height:Math.min(innerHeight,document.querySelector("footer").getBoundingClientRect().bottom+16)})');
  const shot = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, clip: { x: 0, y: 0, ...viewport, scale: 1 } });
  fs.writeFileSync(path.join(directory, 'panel.png'), Buffer.from(shot.data, 'base64'));

  await evaluate('document.querySelector("#appearance").click()');
  assert.equal(await evaluate('document.querySelector("#appearance-dialog").open'), true);
  assert.equal(await evaluate('document.querySelectorAll("[data-theme]").length'), 8);
  for (const theme of ['sage', 'neutral', 'blue', 'sand', 'rose', 'lavender', 'mint', 'graphite']) {
    const result = await evaluate(`window.deskcue.command({type:'settings',theme:'${theme}'})`); assert.equal(result.ok, true);
  }
  await evaluate(`document.querySelector('[data-image="${imageId}"]').click()`); await sleep(150);
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#wallpaper")).backgroundImage.startsWith("url(")'), true);
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#wallpaper")).backgroundSize'), 'cover');
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#wallpaper")).backgroundPosition'), '50% 50%');
  await evaluate(`document.querySelector('[data-image="${webpId}"]').click()`);
  await sleep(150);
  assert.equal(await evaluate(`(async () => {
    const state = await window.deskcue.read();
    if (!state.backgroundImage.startsWith('deskcue-background://image/')) return false;
    const image = new Image();
    image.src = state.backgroundImage;
    await image.decode();
    return image.naturalWidth === 2 && image.naturalHeight === 2;
  })()`), true);
  await evaluate('document.querySelector("#plain-background").click()'); await sleep(100);
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#wallpaper")).backgroundImage'), 'none');
  await evaluate('document.querySelector("#appearance-close").click()');
  await evaluate("window.deskcue.command({type:'settings',theme:'sage'})");

  // Exercise the actual editor form and save IPC, rather than only writing test data.
  await evaluate('document.querySelector("#add").click()');
  await evaluate(`document.querySelector('[name=title]').value='界面保存与重启验证'; document.querySelector('[name=category]').value='action'; document.querySelector('[name=category]').dispatchEvent(new Event('change')); document.querySelector('[name=reminderMode]').value='off'; document.querySelector('[name=reminderMode]').dispatchEvent(new Event('change')); document.querySelector('#task-form').requestSubmit()`);
  await waitForDialog();
  await evaluate('document.querySelector("#add").click()');
  const weeklyOptions = '#weekday-field input[name="weekdays"]';
  const checkedWeekdays = `Array.from(document.querySelectorAll('${weeklyOptions}:checked'), input => Number(input.value))`;
  await evaluate(`document.querySelector('[name=title]').value='界面新增工作日提醒';
    const frequency = document.querySelector('[name=frequency]');
    frequency.value='weekly'; frequency.dispatchEvent(new Event('change'));
    document.querySelector('#task-form').requestSubmit()`);
  assert.equal(await evaluate('document.querySelector("#editor").open && !document.querySelector("#weekday-error").hidden'), true);
  assert.equal(await evaluate(`document.querySelectorAll('${weeklyOptions}').length`), 7);
  await evaluate(`for (const input of document.querySelectorAll('${weeklyOptions}')) {
    if (Number(input.value) >= 1 && Number(input.value) <= 5) input.click();
  } document.querySelector('#task-form').requestSubmit()`);
  await waitForDialog();
  let disk = JSON.parse(fs.readFileSync(path.join(directory, 'tasks.json'), 'utf8'));
  assert.equal(disk.tasks.some(task => task.title === '界面保存与重启验证'), true);
  const newWeekly = disk.tasks.find(task => task.title === '界面新增工作日提醒');
  assert.equal(newWeekly.frequency, 'weekly');
  assert.deepEqual(newWeekly.weekdays, [1, 2, 3, 4, 5]);
  const multiRow = `.task[data-id="${newWeekly.id}"]`;
  assert.match(await evaluate(`document.querySelector('${multiRow} .time-cell').textContent`), /周一至周五 09:00/);
  const daily = disk.tasks.find(task => task.category === 'daily');
  const waiting = disk.tasks.find(task => task.category === 'waiting');
  let result = await evaluate(`window.deskcue.command(${JSON.stringify({ type: 'complete', id: daily.id })})`);
  assert.equal(result.ok, true); assert.equal(result.state.tasks.find(task => task.id === daily.id).status, 'active');
  result = await evaluate(`window.deskcue.command(${JSON.stringify({ type: 'transfer', id: waiting.id })})`);
  assert.equal(result.ok, true); assert.equal(result.state.tasks.find(task => task.id === waiting.id).category, 'action');
  result = await evaluate(`window.deskcue.command(${JSON.stringify({ type: 'cancel', id: waiting.id })})`);
  assert.equal(result.ok, true); assert.ok(result.state.tasks.find(task => task.id === waiting.id).canceledAt);
  result = await evaluate(`window.deskcue.command(${JSON.stringify({ type: 'restore', id: waiting.id })})`);
  assert.equal(result.ok, true);
  result = await evaluate('window.deskcue.command({type:"settings",compact:true})'); assert.equal(result.ok, true);
  await sleep(300); assert.equal(await evaluate('innerHeight < 250'), true);
  assert.equal(await evaluate(`document.querySelector('.zone-clock').getBoundingClientRect().height > 0 &&
    document.querySelector('footer #time-zone').getBoundingClientRect().bottom <= innerHeight`), true);
  result = await evaluate('window.deskcue.command({type:"settings",compact:false})'); assert.equal(result.ok, true);
  await cdp('Page.reload'); await sleep(800);
  const read = await evaluate('window.deskcue.read()');
  assert.equal(read.tasks.length, 6); assert.equal(read.dataDirectory.toLowerCase(), directory.toLowerCase());
  const peerInput = { title: '拖拽测试同级事项', category: 'action', priority: 0, reminderMode: 'off', dueAt: null };
  const peerResult = await evaluate(`window.deskcue.command(${JSON.stringify({type:'save',task:peerInput})})`);
  const peer = peerResult.state.tasks.find(task => task.title === peerInput.title);
  const action = peerResult.state.tasks.find(task => task.category === 'action' && task.id !== peer.id && task.priority === 0);
  const moved = await evaluate(`window.deskcue.command(${JSON.stringify({type:'reorder',id:peer.id,targetId:action.id})})`);
  assert.equal(moved.ok, true); assert.equal(moved.state.tasks.filter(t=>t.category==='action' && t.priority===0)[0].id, peer.id);
  const auto = await evaluate("window.deskcue.command({type:'auto-sort'})");
  assert.equal(auto.state.tasks.filter(t=>t.category==='action' && t.priority===0)[0].id, action.id);
  const originalFrame = inspectWindowFrame();
  for (const mode of ['desktop', 'top', 'normal']) {
    const result = await evaluate(`window.deskcue.command({type:'settings',mode:'${mode}'})`);
    assert.equal(result.ok, true, result.error); assert.equal(result.state.settings.mode, mode);
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".resize-e")).display !== "none"'), mode === 'desktop');
    if (mode === 'desktop') {
      checkDesktopFrame();
      const geometry = '({x:screenX,y:screenY,width:innerWidth,height:innerHeight})';
      const desktopBounds = await evaluate(geometry);
      await evaluate('document.querySelector("#add").click()');
      await waitForDialog(true);
      assert.equal(inspectWindowFrame().Child, false);
      assert.equal(await evaluate('document.activeElement.name'), 'title');
      await cdp('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyA', key: 'A', text: 'A', windowsVirtualKeyCode: 65 });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyA', key: 'A', windowsVirtualKeyCode: 65 });
      assert.equal(await evaluate('document.activeElement.value'), 'A');
      await evaluate('document.querySelector("#cancel-edit").click()');
      await waitForDesktopPanel();
      assert.deepEqual(await evaluate(geometry), desktopBounds);
      await evaluate('document.querySelector("#add").click()');
      await waitForDialog(true);
      const title = '桌面模式输入验证';
      await cdp('Input.insertText', { text: title });
      await evaluate(`document.querySelector('#editor [name="reminderMode"]').value = 'off';
        document.querySelector('#task-form').requestSubmit()`);
      await waitForDesktopPanel();
      assert.equal(await evaluate('window.deskcue.read().then(state => state.settings.mode)'), 'desktop');
      assert.equal(await evaluate(`window.deskcue.read().then(state => state.tasks.filter(task => task.title === ${JSON.stringify(title)}).length)`), 1);
      assert.deepEqual(await evaluate(geometry), desktopBounds);
      checkDesktopFrame();
      for (const close of [
        'document.querySelector("#time-zone-close").click()',
        'document.querySelector("#time-zone-dialog").requestClose()',
        'document.querySelector("#time-zone-form").requestSubmit()',
      ]) {
        await evaluate('document.querySelector("#time-zone").click()');
        await waitForDialog(true, '#time-zone-dialog');
        assert.equal(inspectWindowFrame().Child, false);
        assert.equal(await evaluate('document.activeElement.id'), 'time-zone-search');
        await cdp('Input.insertText', { text: 'Los Angeles' });
        assert.equal(await evaluate('document.querySelector("#time-zone-search").value'), 'Los Angeles');
        assert.equal(await evaluate('document.querySelector("#time-zone-options").value'), DEFAULT_ZONE);
        await evaluate(close);
        await waitForDesktopPanel('#time-zone-dialog');
        assert.deepEqual(await evaluate(geometry), desktopBounds);
      }
      const bounds = await evaluate('({width:innerWidth,height:innerHeight})');
      const x = bounds.width - 2;
      const y = Math.floor(bounds.height / 2);
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + 45, y, button: 'left', buttons: 1 });
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + 45, y, button: 'left', buttons: 0, clickCount: 1 });
      await sleep(250);
      assert.equal(await evaluate('innerWidth'), bounds.width + 45);
      assert.equal(await evaluate('innerHeight'), bounds.height);
      const origin = await evaluate('({x:screenX,y:screenY})');
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 2, y: 2, button: 'left', buttons: 1, clickCount: 1 });
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: -18, y: -18, button: 'left', buttons: 1 });
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: -18, y: -18, button: 'left', buttons: 0, clickCount: 1 });
      await sleep(250);
      assert.deepEqual(await evaluate('({x:screenX,y:screenY,width:innerWidth,height:innerHeight})'),
        { x: origin.x - 20, y: origin.y - 20, width: bounds.width + 65, height: bounds.height + 20 });
      checkDesktopFrame();
    } else {
      const frame = inspectWindowFrame();
      assert.equal(frame.Child, false);
      assert.equal(frame.Thick, originalFrame.Thick);
      assert.equal(frame.Region, originalFrame.Region);
    }
  }
  const beforeRestart = await evaluate('window.deskcue.read()');
  stop(); await sleep(800); await launch();
  const afterRestart = await evaluate('window.deskcue.read()');
  assert.deepEqual(afterRestart.tasks, beforeRestart.tasks);
  assert.equal(afterRestart.tasks.find(task => task.id === weekly.id).weeklyMisses.length, 2);
  await evaluate(`document.querySelector('${weeklyRow} .task-title').click()`);
  assert.deepEqual(await evaluate(checkedWeekdays), [weekday(today)]);
  await evaluate('document.querySelector("#cancel-edit").click()');
  await evaluate(`document.querySelector('${multiRow} .task-title').click()`);
  assert.deepEqual(await evaluate(checkedWeekdays), [1, 2, 3, 4, 5]);
  await evaluate(`for (const input of document.querySelectorAll('${weeklyOptions}')) {
    if ([0, 2, 4].includes(Number(input.value))) input.click();
  } document.querySelector('#task-form').requestSubmit()`);
  await waitForDialog();
  await evaluate(`document.querySelector('${weeklyRow} .complete').click()`); await sleep(200);
  assert.equal(await evaluate(`!!document.querySelector('${weeklyNotice}') && !document.querySelector('${weeklyRow}').classList.contains('reminding')`), true);
  await evaluate(`document.querySelector('${weeklyNotice} button').click()`); await sleep(200);
  assert.equal(await evaluate(`!!document.querySelector('${weeklyNotice}')`), false);
  stop(); await sleep(800); await launch();
  assert.equal(await evaluate(`!!document.querySelector('${weeklyNotice}')`), false);
  await evaluate(`document.querySelector('${multiRow} .task-title').click()`);
  assert.deepEqual(await evaluate(checkedWeekdays), [1, 3, 5, 0]);
  await evaluate('document.querySelector("#cancel-edit").click()');
  const confirmed = (await evaluate('window.deskcue.read()')).tasks.find(task => task.id === weekly.id);
  assert.equal(confirmed.weeklyMisses.length, 2);
  assert.equal(confirmed.weeklyMisses.every(miss => miss.acknowledged), true);

  const reminderAt = wallTime(Date.now() + 7200000, DEFAULT_ZONE).slice(0, 16);
  const switchTask = { title: '时区切换测试', category: 'action', priority: 1, reminderMode: 'absolute', reminderAt };
  result = await evaluate(`window.deskcue.command(${JSON.stringify({ type: 'save', task: switchTask })})`);
  assert.equal(result.ok, true, result.error);
  const switchId = result.state.tasks.find(task => task.title === switchTask.title).id;
  assert.equal(result.state.tasks.find(task => task.id === switchId).reminding, false);
  const sameInstant = "renderClock(new Date('2026-11-17T01:00:00Z')); document.querySelector('#zone-clock-time').textContent";
  assert.equal(await evaluate(sameInstant), '2026年11月16日 17:00');
  await evaluate(`document.querySelector('#time-zone').click();
    const search = document.querySelector('#time-zone-search');
    search.value = 'Singapore'; search.dispatchEvent(new Event('input'));
    document.querySelector('#time-zone-form').requestSubmit()`);
  await sleep(300);
  const switched = await evaluate('window.deskcue.read()');
  assert.equal(switched.settings.timeZone, 'Asia/Singapore');
  await checkClock('Asia/Singapore');
  assert.equal(await evaluate(sameInstant), '2026年11月17日 09:00');
  assert.equal(switched.tasks.find(task => task.id === switchId).reminderAt, reminderAt);
  assert.equal(switched.tasks.find(task => task.id === switchId).reminding, true);
  assert.equal(switched.tasks.find(task => task.id === weekly.id).weeklyMisses.length, 2);
  result = await evaluate("window.deskcue.command({type:'time-zone', timeZone:'system'})");
  assert.equal(result.ok, true, result.error);
  assert.equal(result.state.settings.timeZone, 'system');
  assert.equal(result.state.settings.effectiveTimeZone, Intl.DateTimeFormat().resolvedOptions().timeZone);
  stop(); await sleep(800); await launch(); await sleep(600);
  const savedZone = (await evaluate('window.deskcue.read()')).settings;
  assert.equal(savedZone.timeZone, 'system');
  const backupBlock = path.join(directory, 'backups', `${dateKey(new Date(), savedZone.effectiveTimeZone)}.json.tmp`);
  fs.mkdirSync(backupBlock);
  try {
    await evaluate('document.querySelector("#compact").click()');
    await sleep(200);
    assert.equal(await evaluate('!document.querySelector("#error").hidden && document.querySelector("#error").textContent.includes("备份未完成")'), true);
  } finally { fs.rmdirSync(backupBlock); }
  result = await evaluate('window.deskcue.command({type:"settings",compact:false})');
  assert.equal(result.ok, true);
  assert.equal(result.state.backupWarning, '');

  const primaryBlock = path.join(directory, 'tasks.json.tmp');
  fs.mkdirSync(primaryBlock);
  try {
    const height = await evaluate('innerHeight');
    result = await evaluate('window.deskcue.command({type:"settings",compact:true})');
    assert.equal(result.ok, false);
    assert.equal(await evaluate('innerHeight'), height);
  } finally { fs.rmdirSync(primaryBlock); }
  console.log(JSON.stringify({ ok: true, executable: launchExecutable, directory, screenshot: path.join(directory, 'panel.png'), rowHeights: layout.map(row=>row.height), checks: ['group-order', 'continuous-reminder', 'single-line-layout', 'daily-help', 'eight-palettes', 'background-gallery-cover', 'webp-decode-and-display', 'drag-order-and-reset', 'english-brand', 'more-menu', '360px-width', 'editor-save', 'daily-closure', 'transfer', 'cancel-restore', 'compact-window', 'reload-persistence', 'three-window-modes', 'desktop-editor-input', 'desktop-time-zone-search', 'desktop-edge-resize', 'process-restart-persistence', 'weekly-catch-up-and-acknowledgement', 'weekly-day-selection-and-edit', 'global-time-zone-switch-and-system-follow', 'backup-warning-persists', 'compact-save-failure-keeps-height', ...(portableDefault ? ['exe-adjacent-data'] : [])] }, null, 2));
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(stop);
