/**
 * 算法进程并发闸门
 *
 * YOLO/SAM 推理非常吃内存/显存，多个请求同时 spawn Python 容易把机器压垮。
 * 这里限制同时运行的算法进程数（默认 2，可用 ALGORITHM_MAX_CONCURRENCY 覆盖），
 * 超出的请求排队等待，而不是直接失败。
 */
const MAX_CONCURRENCY = Math.max(
  1,
  Number(process.env.ALGORITHM_MAX_CONCURRENCY) || 2
);

let active = 0;
const queue = [];

function release() {
  const next = queue.shift();
  if (next) {
    // 槽位直接转交给下一个等待者，active 保持不变
    next();
  } else {
    active = Math.max(0, active - 1);
  }
}

export function withAlgorithmSlot(task) {
  return new Promise((resolve, reject) => {
    const run = () => {
      Promise.resolve()
        .then(task)
        .then(resolve, reject)
        .finally(release);
    };

    if (active < MAX_CONCURRENCY) {
      active += 1;
      run();
    } else {
      queue.push(run);
    }
  });
}

export function getAlgorithmQueueStats() {
  return { active, queued: queue.length, max: MAX_CONCURRENCY };
}
