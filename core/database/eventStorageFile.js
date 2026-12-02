import { appendFile, copyFile, open, rename } from "node:fs/promises";
import { dirname } from "node:path";
import { StringDecoder } from "node:string_decoder";

export default async (app) => {
  const { fs } = app;

  function* readEvents(filePath, jsonl, metadata) {
    const file = fs.openSync(filePath, "r");
    const buffer = Buffer.allocUnsafe(4 * 1024 * 1024);
    const decoder = new StringDecoder("utf8");
    const structure = /["{}[\]]/g;
    const quote = /["\\]/g;
    let state = jsonl ? "record" : "array";
    let empty = true;
    let depth = 0;
    let quoted = false;
    let text = "";
    let position = 0;
    let start = 0;
    let last = "";
    metadata.count = 0;
    try {
      for (;;) {
        const length = fs.readSync(file, buffer, 0, buffer.length, null);
        const chunk = length ? decoder.write(buffer.subarray(0, length)) : decoder.end();
        if (chunk) last = chunk[chunk.length - 1];
        if (depth) {
          text = text.slice(start) + chunk;
          position -= start;
          start = 0;
        } else {
          text = chunk;
          position = 0;
        }
        while (position < text.length) {
          if (depth) {
            const pattern = quoted ? quote : structure;
            pattern.lastIndex = position;
            const match = pattern.exec(text);
            if (!match) {
              position = text.length;
              break;
            }
            position = pattern.lastIndex;
            if (quoted) {
              if (match[0] === "\\") position++;
              else quoted = false;
            } else if (match[0] === '"') quoted = true;
            else if (match[0] === "{" || match[0] === "[") depth++;
            else if (!--depth) {
              metadata.count++;
              yield text.slice(start, position);
              state = "separator";
              empty = false;
            }
            continue;
          }
          const char = text[position++];
          if (/\s/.test(char)) {
            if (jsonl && char === "\n" && state === "separator") state = "record";
            continue;
          }
          if (!jsonl && state === "array" && char === "[") {
            state = "record";
            continue;
          }
          if (!jsonl && state === "separator" && char === ",") {
            state = "record";
            continue;
          }
          if (!jsonl && char === "]" && (state === "separator" || (state === "record" && empty))) {
            state = "end";
            continue;
          }
          if (state !== "record" || char !== "{")
            throw new SyntaxError(`Invalid event storage ${filePath} after record ${metadata.count}`);
          depth = 1;
          start = position - 1;
        }
        if (!length) break;
      }
      if (depth || state === "array" || (!jsonl && state === "record" && !empty))
        throw new SyntaxError(`Incomplete event storage ${filePath} after record ${metadata.count}`);
      metadata.canonical = jsonl ? last === "\n" || !metadata.count : state !== "end";
    } finally {
      fs.closeSync(file);
    }
  }

  const syncDirectory = async (filePath) => {
    if (process.platform === "win32") return;
    const directory = await open(dirname(filePath));
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  };

  const replaceCopy = async (source, target) => {
    await copyFile(source, `${target}.tmp`);
    const file = await open(`${target}.tmp`, "r+");
    try {
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(`${target}.tmp`, target);
    await syncDirectory(target);
  };

  app.eventStorageFile = (path, deFaultVal = [], options = {}) => {
    const jsonl = options.format === "jsonl";
    const stringify = (item) =>
      JSON.stringify(item, null, !jsonl && app.debug && !app.settings.spacelessDb ? "\t" : undefined);
    const filePath = `${path}.${jsonl ? "jsonl" : "json"}`;
    const backup = `${filePath}.backup`;
    const waitName = `eventStorageFile${path}`;
    app.waitInLine.init(waitName, { timeOut: 2 ** 31 - 1 });
    fs.ensureDirSync(dirname(filePath));
    let data = deFaultVal;
    let source;
    let existing = false;
    let metadata;
    for (const candidate of jsonl ? [filePath, backup] : [filePath, backup, `${path}0.json`, `${path}1.json`]) {
      if (!fs.existsSync(candidate)) continue;
      existing = true;
      metadata = {};
      try {
        const started = performance.now();
        const events = readEvents(candidate, jsonl, metadata);
        if (options.load) options.load(events);
        else {
          const records = new Map();
          for (const event of events) {
            const item = JSON.parse(event);
            records.delete(item._id);
            if (!item.__deleted) records.set(item._id, item);
          }
          data = [...records.values()];
        }
        source = candidate;
        console.log(`load ${candidate} ${(performance.now() - started).toFixed(2)}ms`);
        break;
      } catch (error) {
        console.error("eventStorageFile:", `Unable to load ${candidate}`, error);
      }
    }
    if (existing && !source) throw new Error(`No readable event storage or recovery copy for ${filePath}`);
    if (!source && options.load) options.load(deFaultVal.map((item) => JSON.stringify(item)));
    if (source && source !== filePath) console.error("eventStorageFile:", `Recovering ${filePath} from ${source}`);

    let initialized = !!source;
    let hasEntries = !!metadata?.count;
    let compress = false;

    const persist = async (operation) => {
      try {
        return await operation();
      } catch (error) {
        initialized = false;
        console.error("eventStorageFile:", `Persistence failed for ${filePath}`, error);
        throw error;
      }
    };

    function* snapshot() {
      if (options.snapshot) {
        yield* [...options.snapshot()];
        return;
      }
      const records = data.slice();
      const chunkSize = 10000;
      yield "[";
      for (let position = 0; position < records.length; position += chunkSize)
        yield `${position ? "," : ""}${stringify(records.slice(position, position + chunkSize)).slice(1, -1)}`;
    }

    const writeSnapshot = async () => {
      const file = await open(`${filePath}.tmp`, "w");
      try {
        let containsRecords = false;
        for (const chunk of snapshot()) {
          if (!containsRecords) containsRecords = chunk.includes("{");
          await file.writeFile(chunk);
        }
        await file.sync();
        hasEntries = containsRecords;
      } finally {
        await file.close();
      }
      await rename(`${filePath}.tmp`, filePath);
      await syncDirectory(filePath);
      await replaceCopy(filePath, backup);
      initialized = true;
      compress = false;
    };

    const saveFile = () => app.waitInLine.waitInLine(waitName, () => persist(writeSnapshot));
    const ready = source
      ? app.waitInLine.waitInLine(waitName, () =>
          persist(async () => {
            if (source !== filePath) await replaceCopy(source, filePath);
            if (!metadata.canonical) await writeSnapshot();
            else await replaceCopy(filePath, backup);
          }),
        )
      : Promise.resolve();

    let pending = [];
    let draining = false;

    const drain = async () => {
      do {
        const batch = pending;
        pending = [];
        await persist(async () => {
          if (!initialized) await writeSnapshot();
          const events = batch.map(({ event }) => event);
          const entry = jsonl ? `${events.join("\n")}\n` : `${hasEntries ? "," : ""}${events.join(",")}`;
          await appendFile(filePath, entry, { flush: options.flush ?? true });
          hasEntries = true;
          compress = true;
          batch.forEach(({ resolve }) => resolve());
          await appendFile(backup, entry, { flush: options.flush ?? true });
        }).catch((error) => batch.forEach(({ reject }) => reject(error)));
      } while (pending.length && !app.waitInLine.waitInLineCount(waitName));
      if (pending.length) app.waitInLine.waitInLine(waitName, drain);
      else draining = false;
    };

    const save = (item) =>
      new Promise((resolve, reject) => {
        pending.push({ event: stringify(item), resolve, reject });
        if (draining) return;
        draining = true;
        app.waitInLine.waitInLine(waitName, drain);
      });

    const timer = setInterval(
      () => {
        if (compress) saveFile().catch((error) => console.error("eventStorageFile:", error));
      },
      4 * 60 * 60 * 1000 + Math.trunc(Math.random() * 15 * 60 * 1000),
    );
    app.on("exit", -50, () => {
      clearInterval(timer);
      return app.waitInLine.waitInLine(waitName, () => undefined);
    });

    return {
      get: () => (options.load ? undefined : data),
      ready,
      save,
      delete: (_id) => save({ _id, __deleted: true }),
      saveFile,
    };
  };
};
