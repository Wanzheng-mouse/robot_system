import { readFileSync } from 'node:fs';
import { once } from 'node:events';

const projectPortFile = new URL('../.env.development.local', import.meta.url);
const portKey = /^[ \t]*IPRIS_BACKEND_PORT[ \t]*=[ \t]*([^#\r\n]*)/m;

// Resolve relative to the project, not cwd: both `npm run dev:backend` and
// `cd backend && npm start` must agree with Vite.
export function resolveBackendPort(env = process.env, localFile = projectPortFile) {
  let local;
  if (env.NODE_ENV !== 'production' && env.IPRIS_BACKEND_PORT === undefined && env.PORT === undefined) {
    try {
      local = readFileSync(localFile, 'utf8').match(portKey)?.[1].trim().replace(/^(['"])(.*)\1$/, '$2');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const raw = env.IPRIS_BACKEND_PORT ?? env.PORT ?? local ?? '3000';
  const port = Number(raw);
  if (!/^\d{1,5}$/.test(raw) || port < 1 || port > 65535) {
    throw new Error('IPRIS_BACKEND_PORT（或 PORT）必须是 1–65535 的端口号');
  }
  return port;
}

// Do not start a second backend on an unrelated port when a stale instance
// still owns this one. Vite would continue talking to the stale instance.
export async function listenOnBackendPort(app, port) {
  const server = app.listen(port, '0.0.0.0');
  try {
    await once(server, 'listening');
    return server;
  } catch (error) {
    if (error.code === 'EADDRINUSE') {
      throw new Error(`后端端口 ${port} 已被占用，未启动第二个后端。请确认正在运行的后端版本，或通过 IPRIS_BACKEND_PORT 给前后端配置同一个其他端口。`, { cause: error });
    }
    throw error;
  }
}
