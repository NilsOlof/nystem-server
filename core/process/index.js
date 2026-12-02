import { fork, spawn } from "node:child_process";
import { resolve } from "node:path";
import { createInterface } from "node:readline";

export default (app) => {
  const services = new Map();
  app.on("processCreate", async (query) => {
    let {
      name,
      module,
      executable,
      count = app.settings.processes?.[name] ?? 0,
      options = {},
      settings = {},
      maxQueue = 1000,
      timeout = 120000,
      restart = true,
    } = query;
    if (query.handled) return;
    if (!Number.isInteger(count) || count < 0) throw new Error(`Invalid process count for ${name}`);
    if (count === 0) return;
    if (services.has(name)) throw new Error(`Process service already exists: ${name}`);
    if (!executable) module = resolve(app.__dirname, module);
    const service = {};
    const queue = [];
    const lanes = executable ? { lookup: 1, read: 3, write: 1 } : { default: 1 };
    const workers = [];
    let stopping = false;
    let stopped;
    let failed;
    let messageId = 0;
    let active = 0;
    let drain;
    let restarts = 0;
    let restarted = 0;

    const report = (event, query) =>
      app
        .event("processNotification", { name, event, query })
        .catch((error) => console.error(`[process:${name}]`, error));
    const rejectQueue = (error) => {
      for (const job of queue.splice(0)) job.reject(error);
      if (!active) drain?.();
    };
    const dispatch = () => {
      if (failed) {
        if (!active) drain?.();
        return;
      }
      for (const worker of workers) {
        if (!queue.length) break;
        if (!worker.ready || worker.exited) continue;
        for (const [lane, capacity] of Object.entries(lanes)) {
          let occupied = [...worker.jobs.values()].filter((job) => job.lane === lane).length;
          while (occupied < capacity) {
            const index = queue.findIndex((job) => job.lane === lane);
            if (index === -1) break;
            const [job] = queue.splice(index, 1);
            worker.jobs.set(job.messageId, job);
            occupied++;
            active++;
            job.timer = setTimeout(() => {
              worker.error = new Error(`Process event timed out: ${name}.${job.event}`);
              worker.child.kill("SIGKILL");
            }, timeout);
            try {
              worker.send(
                {
                  kind: "request",
                  messageId: job.messageId,
                  event: job.event,
                  query: job.query,
                  cancellable: job.cancellable,
                },
                (error) => {
                  if (error) {
                    worker.error = error;
                    worker.child.kill("SIGKILL");
                  }
                },
              );
            } catch (error) {
              clearTimeout(job.timer);
              job.reject(error);
              worker.jobs.delete(job.messageId);
              occupied--;
              active--;
              queueMicrotask(dispatch);
            }
          }
        }
      }
      if (!active && !queue.length) drain?.();
    };

    const start = (replacement = false) =>
      new Promise((resolveReady, rejectReady) => {
        const child = executable
          ? spawn(executable, [], {
              cwd: app.__dirname,
              stdio: ["pipe", "pipe", "pipe"],
              detached: process.platform !== "win32",
            })
          : fork(new URL("./worker.js", import.meta.url), [], {
              cwd: app.__dirname,
              serialization: "advanced",
              stdio: ["ignore", "pipe", "pipe", "ipc"],
              execArgv: [],
            });
        const send = executable
          ? (message, callback) => child.stdin.write(`${JSON.stringify(message)}\n`, callback)
          : child.send.bind(child);
        const worker = { child, send, jobs: new Map(), ready: false, exited: false };
        workers.push(worker);
        worker.closed = new Promise((resolveClosed) => {
          worker.resolveClosed = resolveClosed;
        });
        const startupTimer = setTimeout(() => {
          worker.error = new Error(`Worker startup timed out: ${name}`);
          child.kill("SIGKILL");
        }, timeout);
        if (!executable)
          child.stdout.on("data", (data) => {
            console.log(`[process:${name}:${child.pid}] ${data.toString().trimEnd()}`);
          });
        child.stderr.on("data", (data) => {
          console.error(`[process:${name}:${child.pid}] ${data.toString().trimEnd()}`);
        });
        child.on("error", (error) => {
          worker.error = error;
        });
        const onMessage = (message) => {
          if (message.kind === "ready") {
            clearTimeout(startupTimer);
            worker.ready = true;
            resolveReady();
            report("ready", { pid: child.pid });
            dispatch();
          } else if (message.kind === "initError") {
            worker.error = Object.assign(new Error(message.error.message), message.error);
            child.kill("SIGKILL");
          } else if (message.kind === "replyData") {
            const job = worker.jobs.get(message.messageId);
            if (!job) return;
            job.data ||= [];
            for (const record of message.data) job.data.push(record);
          } else if (message.kind === "reply") {
            const job = worker.jobs.get(message.messageId);
            if (!job) return;
            clearTimeout(job.timer);
            if (message.error) job.reject(Object.assign(new Error(message.error.message), message.error));
            else if (job.data) {
              for (const record of message.query.data) job.data.push(record);
              job.resolve({ ...message.query, data: job.data });
            } else job.resolve(message.query);
            worker.jobs.delete(job.messageId);
            active--;
            dispatch();
          } else if (message.kind === "notification") report(message.event, message.query);
          else if (message.kind === "stopped") worker.stopped = true;
          else if (message.kind === "stopError") {
            worker.error = Object.assign(new Error(message.error.message), message.error);
            child.kill("SIGKILL");
          }
        };
        if (executable) {
          child.stdin.on("error", (error) => {
            worker.error ||= error;
          });
          createInterface({ input: child.stdout }).on("line", (line) => {
            let message;
            try {
              message = JSON.parse(line);
            } catch (error) {
              worker.error = error;
              child.kill("SIGKILL");
              return;
            }
            onMessage(message);
          });
        } else child.on("message", onMessage);
        child.on("close", (code, signal) => {
          clearTimeout(startupTimer);
          worker.exited = true;
          worker.resolveClosed();
          const error = worker.error || new Error(`Worker exited: ${name} (${code ?? signal})`);
          if (!worker.stopped) worker.error = error;
          if (!worker.ready) rejectReady(error);
          for (const job of worker.jobs.values()) {
            clearTimeout(job.timer);
            job.reject(new Error(`${error.message}; outcome unknown`));
            active--;
          }
          worker.jobs.clear();
          report("exit", { pid: child.pid, code, signal });
          if (!stopping) {
            if (Date.now() - restarted > 10 * 60 * 1000) restarts = 0;
            if ((worker.ready || replacement) && restart && restarts < 3) {
              worker.retired = true;
              restarts++;
              restarted = Date.now();
              worker.restartTimer = setTimeout(
                () => {
                  if (!stopping) start(true).catch((error) => console.error(`[process:${name}]`, error));
                },
                250 * 2 ** (restarts - 1),
              );
            } else {
              failed = new Error(`${error.message}; request not dispatched`);
              rejectQueue(failed);
            }
          }
          if (stopping && !workers.some((worker) => !worker.exited && worker.ready)) rejectQueue(error);
          dispatch();
        });
        send({ kind: "init", module, settings, options, __dirname: app.__dirname }, (error) => {
          if (error) {
            worker.error = error;
            child.kill("SIGKILL");
          }
        });
      });

    service.event = (event, query = {}, signal) => {
      if (signal?.aborted) return Promise.reject(signal.reason);
      if (stopping || failed) return Promise.reject(failed || new Error(`Process service is stopping: ${name}`));
      if (queue.length >= maxQueue) return Promise.reject(new Error(`Process queue is full: ${name}`));
      return new Promise((resolve, reject) => {
        let lane = "default";
        if (executable) {
          if (["save", "delete", "saveFile"].includes(event)) lane = "write";
          else lane = ["get", "size"].includes(event) ? "lookup" : "read";
        }
        const job = { event, query, lane, messageId: ++messageId, resolve, reject, cancellable: !!signal };
        const abort = () => {
          const index = queue.indexOf(job);
          if (index !== -1) {
            queue.splice(index, 1);
            job.reject(signal.reason);
          } else {
            const worker = workers.find((worker) => worker.jobs.has(job.messageId));
            if (worker) worker.send({ kind: "cancel", messageId: job.messageId });
          }
        };
        signal?.addEventListener("abort", abort, { once: true });
        job.resolve = (result) => {
          signal?.removeEventListener("abort", abort);
          resolve(result);
        };
        job.reject = (error) => {
          signal?.removeEventListener("abort", abort);
          reject(error);
        };
        queue.push(job);
        dispatch();
      });
    };
    service.status = () => ({
      name,
      count,
      active,
      queued: queue.length,
      stopping,
      failed: failed?.message,
      pids: workers.filter((worker) => !worker.exited).map((worker) => worker.child.pid),
    });
    service.stop = () =>
      (stopped ||= (async () => {
        stopping = true;
        for (const worker of workers) clearTimeout(worker.restartTimer);
        // Existing work drains, but a worker lost during shutdown cannot consume its queue.
        if (!workers.some((worker) => !worker.exited && worker.ready))
          rejectQueue(new Error(`No workers available: ${name}`));
        let timer;
        try {
          await Promise.race([
            (async () => {
              await new Promise((resolve) => {
                drain = resolve;
                dispatch();
              });
              for (const worker of workers) if (!worker.exited) worker.send({ kind: "stop" });
              await Promise.all(workers.map((worker) => worker.closed));
              const incomplete = workers.find((worker) => !worker.stopped && worker.ready && !worker.retired);
              if (incomplete) throw incomplete.error || new Error(`Worker did not flush: ${name}`);
            })(),
            new Promise((resolve, reject) => {
              timer = setTimeout(() => reject(new Error(`Process shutdown timed out: ${name}`)), timeout);
            }),
          ]);
        } finally {
          clearTimeout(timer);
          rejectQueue(new Error(`Process service stopped: ${name}`));
          for (const worker of workers) if (!worker.exited) worker.child.kill("SIGKILL");
          await Promise.all(workers.map((worker) => worker.closed));
          services.delete(name);
        }
      })());
    service.cancel = () =>
      (stopped ||= (async () => {
        stopping = true;
        const error = new Error(`Process service cancelled: ${name}`);
        for (const worker of workers) clearTimeout(worker.restartTimer);
        rejectQueue(error);
        for (const worker of workers) if (!worker.exited) worker.child.kill("SIGKILL");
        await Promise.all(workers.map((worker) => worker.closed));
        services.delete(name);
      })());
    services.set(name, service);
    try {
      await Promise.all(Array.from({ length: count }, start));
    } catch (error) {
      failed = error;
      await service.stop().catch(() => {});
      throw error;
    }
    return { ...query, handled: true };
  });
  app.on("processEvent", async (query) => {
    if (query.handled || !services.has(query.name)) return;
    return services
      .get(query.name)
      .event(query.event, query.query, query.signal)
      .then(
        (result) => ({ ...query, handled: true, result }),
        (error) => ({ ...query, handled: true, error: error.message }),
      );
  });
  app.on("processStatus", (query) => ({
    ...query,
    services: [...(query.services || []), ...[...services.values()].map((service) => service.status())],
  }));
  app.on("processStop", async (query) => {
    if (query.handled) return;
    const selected = query.name ? [services.get(query.name)].filter(Boolean) : [...services.values()];
    if (!selected.length) return;
    const results = await Promise.allSettled(selected.map((service) => service.stop()));
    const errors = results.filter((result) => result.status === "rejected").map((result) => result.reason);
    if (errors.length) throw new AggregateError(errors, "Process shutdown failed");
    return { ...query, handled: true };
  });
  app.on("processCancel", async (query) => {
    if (query.handled || !services.has(query.name)) return;
    await services.get(query.name).cancel();
    return { ...query, handled: true };
  });
  app.on("exit", -100, () => app.event("processStop"));
};
