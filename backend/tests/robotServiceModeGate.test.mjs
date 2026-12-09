import assert from 'node:assert/strict';
import { test } from 'node:test';

import { RobotService } from '../services/robotService.js';
import { beginRunMode, endRunMode } from '../services/executionMode.js';

const fixture = t => {
  const service = new RobotService();
  const sent = [];
  service.proc = {
    killed: false,
    stdin: {
      write(line) {
        sent.push(JSON.parse(line));
        return true;
      }
    }
  };
  service.ready = true;
  service.stopping = false;
  service.lastState = { simulated: true };
  t.after(() => {
    if (service.inFlight?.timer) clearTimeout(service.inFlight.timer);
    for (const task of service.queue) if (task.timer) clearTimeout(task.timer);
  });
  return { service, sent };
};

test('state frame top-level ts survives transport delay and is never replaced by receive time', t => {
  const { service } = fixture(t);
  const sampled = '2020-01-01T00:00:00.000Z';
  const before = Date.now();
  service.handleLine(JSON.stringify({ type: 'state', ts: sampled, data: { tcp: [1, 2, 3, 0, 0, 0] } }));
  const state = service.getState();
  assert.equal(state.ts, sampled);
  assert.equal(state.clock, 'utc');
  assert.ok(state.receivedAt >= before);
  assert.ok(Date.parse(state.ts) < state.receivedAt);

  service.handleLine(JSON.stringify({ type: 'state', data: { tcp: [1, 2, 3, 0, 0, 0] } }));
  const missing = service.getState();
  assert.equal(missing.ts, null);
  assert.equal(missing.clock, null);
});

test('queued motion is rejected when a validation run starts before dispatch', async t => {
  const { service, sent } = fixture(t);
  // A blocker keeps the first command in the queue without sending it.
  service.inFlight = { id: 'blocker', action: 'blocked' };
  const queued = service.execute('move_tcp', { target: [1, 2, 3] }, { timeoutMs: 10_000 });
  const rejected = assert.rejects(queued, /算法验证模式禁止/);

  beginRunMode('late-validation', 'validation');
  try {
    service.inFlight = null;
    service.pump();
    await rejected;
  } finally {
    endRunMode('late-validation');
  }
  assert.deepEqual(sent, []);
  assert.equal(service.queue.length, 0);
});

test('estop and cancel paths still reach the send port under validation mode', async t => {
  const { service, sent } = fixture(t);
  beginRunMode('validation-with-safety', 'validation');
  try {
    service.inFlight = { id: 'blocker', action: 'blocked' };
    const safety = service.execute('reset_estop', {}, { priority: 'estop', timeoutMs: 10_000 });
    service.inFlight = null;
    service.pump();
    assert.deepEqual(sent.map(item => item.action), ['reset_estop']);

    service.handleLine(JSON.stringify({ type: 'response', id: sent[0].id, ok: true, data: { ok: true } }));
    await safety;
    const sendRaw = service.sendRaw.bind(service);
    service.sendRaw = payload => {
      const written = sendRaw(payload);
      if (payload.action === 'cancel') {
        setImmediate(() => service.handleLine(
          JSON.stringify({ type: 'response', id: payload.id, ok: true, data: {} })
        ));
      }
      return written;
    };
    await service.cancelCurrent();
    assert.ok(sent.some(item => item.action === 'cancel'));
  } finally {
    endRunMode('validation-with-safety');
  }
});
