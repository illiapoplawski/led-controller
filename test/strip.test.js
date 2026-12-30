import test from 'node:test';
import assert from 'node:assert/strict';
import { Strip, packet, parse } from '../docs/strip.js';
import { levelAt, scaleColor } from '../docs/fade.js';

const hex = (b) => Buffer.from(b).toString('hex');

/** Simulated P065: answers the handshake and ignores commands before it. */
function fakeDevice({ accept = true } = {}) {
  const seen = [];
  let listener, busy = false, authed = false, connected = false;
  const emit = (cmd, payload) => {
    const bytes = packet(cmd, payload, 0xa1);
    listener({ target: { value: new DataView(bytes.buffer) } });
  };
  const write = {
    async writeValueWithResponse(p) {
      assert.equal(busy, false, 'overlapping GATT write');
      busy = true;
      await new Promise((r) => setTimeout(r, 1));
      busy = false;
      const body = [...p.subarray(3, -2)];
      if (p[1] === 0) emit(0, [...body, 0x12, 0x34]);
      else if (p[1] === 1) { authed = accept && hex(body) === '43434849501234'; emit(1, [0x43, 0, 0, 0, 0, +authed]); }
      else if (authed) seen.push(hex(p));
    },
  };
  const notify = { addEventListener: (_, f) => { listener = f; }, async startNotifications() {} };
  const gatt = {
    async connect() { connected = true; return gatt; },
    disconnect() { connected = false; },
    async getPrimaryService() { return { getCharacteristic: async (id) => (id === 0xa065 ? write : notify) }; },
  };
  return { gatt, seen, isConnected: () => connected };
}

test('packets match the documented examples', () => {
  assert.equal(hex(packet(0x15, [255, 0, 0])), 'a01506ff000025c0');
  assert.deepEqual(parse(Buffer.from('a1150401f11c', 'hex')), { command: 0x15, payload: [1] });
  assert.equal(parse(Buffer.from('a1150401f11d', 'hex')), null);
});

test('handshake, then concurrent commands are sent in order', async () => {
  const d = fakeDevice();
  const s = new Strip(d);
  await s.connect();
  await Promise.all([s.color([9, 0, 0]), s.brightness(100), s.power(true)]);
  assert.deepEqual(d.seen.map((p) => p.slice(2, 4)), ['15', '13', '11']);
  assert.equal(d.seen[0].slice(6, 14), '090000ff');
});

test('rejected handshake disconnects', async () => {
  const d = fakeDevice({ accept: false });
  await assert.rejects(new Strip(d).connect(), /rejected/);
  assert.equal(d.isConnected(), false);
});

test('fade timing does not depend on brightness', () => {
  for (const high of [0.1, 0.35, 1]) {
    assert.ok(Math.abs(levelAt(0, 0.05, high) - 0.05) < 1e-9);
    assert.ok(Math.abs(levelAt(0.5, 0.05, high) - high) < 1e-9);
  }
  assert.ok(levelAt(0.5, 0.6, 0.2) <= 0.2, 'never exceeds the brightest point');
});

test('dim levels stay lit; zero is off', () => {
  assert.deepEqual(scaleColor([255, 0, 0], 0.01), [1, 0, 0]);
  assert.deepEqual(scaleColor([255, 0, 0], 0), [0, 0, 0]);
  assert.deepEqual(scaleColor([255, 100, 0], 1), [255, 100, 0]);
});
