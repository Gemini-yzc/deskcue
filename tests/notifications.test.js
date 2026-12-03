const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { validateTask, reminderState } = require('../src/domain');

test('系统通知失败后限速重试，展示后才记录全部已通知事项', () => {
  const filename = path.join(__dirname, '../main.js');
  const load = createRequire(filename);
  const attempts = [];
  let now = Date.parse('2026-11-17T12:00:00Z');
  class TestClock extends Date {
    constructor() { super(now); }
    static now() { return now; }
  }
  class TestNotification extends EventEmitter {
    static isSupported() { return true; }
    constructor(options) {
      super();
      this.options = options;
    }
    show() { attempts.push(this); }
  }
  const log = [];
  const fakeElectron = {
    app: {
      setName() {}, setAppUserModelId() {}, setPath() {}, setAppLogsPath() {},
      requestSingleInstanceLock: () => false, quit() {}, on() {},
    },
    protocol: { registerSchemesAsPrivileged() {} },
    Notification: TestNotification,
  };
  const context = vm.createContext({
    require: name => name === 'electron' ? fakeElectron : name === 'node:fs' ? { mkdirSync() {} } : load(name),
    __dirname: path.dirname(filename), process: { argv: [], env: {} },
    Date: TestClock, setTimeout: () => 1, clearTimeout() {},
    console: { error: message => log.push(message) },
  });
  const items = Array.from({ length: 5 }, (_, index) => validateTask({ title: `样例 ${index + 1}`,
    category: 'action', priority: 1, reminderMode: 'absolute', reminderAt: '2026-11-17T11:00' }, null, new Date(now), 'UTC'));
  context.fixture = { tasks: items, settings: { effectiveTimeZone: 'UTC' } };
  vm.runInContext(`${fs.readFileSync(filename, 'utf8')}
    state = fixture;
    store = { save: next => { fixture.tasks = next.tasks; return next; } };
    globalThis.send = sendReminders;`, context, { filename });
  const deliveries = new Map(items.map(item => [item.id, {
    title: item.title, key: reminderState(item, new Date(now), 'UTC').key, dates: [],
  }]));

  context.send(deliveries);
  assert.equal(attempts.length, 1);
  attempts[0].emit('failed', null, 'fixture failure');
  assert.equal(log.length, 1);
  assert.ok(context.fixture.tasks.every(item => item.notifiedKey === ''));
  now += 59000;
  context.send(deliveries);
  assert.equal(attempts.length, 1);
  now += 1000;
  context.send(deliveries);
  assert.equal(attempts.length, 2);
  assert.match(attempts[1].options.title, /5 项/);
  assert.match(attempts[1].options.body, /其余提醒/);
  attempts[1].emit('show');
  assert.ok(context.fixture.tasks.every(item => item.notifiedKey === deliveries.get(item.id).key));
});
