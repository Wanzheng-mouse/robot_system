import assert from 'node:assert/strict';
import { test } from 'node:test';
import { explainInputCatalogError, RunsApiError } from '../../src/hooks/algorithmRuns';

test('expired session and forbidden access have distinct recovery guidance without a health probe', async () => {
  let probes = 0;
  const health = async () => { probes++; return { status: 'online' }; };
  assert.match(await explainInputCatalogError(new RunsApiError('test', 401), health), /重新登录/);
  assert.match(await explainInputCatalogError(new RunsApiError('test', 403), health), /无权/);
  assert.equal(probes, 0);
});

test('timeout and broken proxy are reported as availability failures, not a recipe or session issue', async () => {
  const health = async () => { throw new Error('connection refused'); };
  assert.match(await explainInputCatalogError(new DOMException('request timed out', 'TimeoutError'), health), /后端未响应/);
  assert.match(await explainInputCatalogError(new RunsApiError('bad gateway', 502), health), /前端代理/);
});

test('old running backend and a failed catalogue on a capable backend are differentiated', async () => {
  const missing = new RunsApiError('missing', 404);
  assert.match(await explainInputCatalogError(missing, async () => ({ status: 'online' })), /不支持离线图像输入/);
  const healthy = async () => ({ status: 'online', features: { algorithmInputVersion: 1 } });
  assert.match(await explainInputCatalogError(missing, healthy), /HTTP 404/);
  assert.match(await explainInputCatalogError(new Error('invalid response'), healthy), /返回的样例目录不可用/);
});
