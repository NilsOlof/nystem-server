import { call, entryId } from "./workspace";

const cache = new Map();
const jobs = new Map();
const queue = [];
let running = 0;

const thumbnailKey = (entry, size) => [entryId(entry), entry.modified, size].join(":");

export const cachedThumbnail = (entry, size) =>
  [size, 720, 360].map((size) => cache.get(thumbnailKey(entry, size))).find(Boolean);

export const isCached = (entry, size) => cache.has(thumbnailKey(entry, size));

const pump = () => {
  while (running < 5 && queue.length) {
    const { key, entry, size, listeners } = queue.shift();
    if (!listeners.size) {
      jobs.delete(key);
      continue;
    }
    running++;
    call(entry.asset ? "libraryThumbnail" : "thumbnail", { path: entryId(entry), size })
      .then(
        (source) => {
          if (cache.size >= 360) cache.delete(cache.keys().next().value);
          cache.set(key, source);
          listeners.forEach((listener) => listener(source));
        },
        () => {},
      )
      .finally(() => {
        running--;
        jobs.delete(key);
        pump();
      });
  }
};

export const loadThumbnail = (entry, size, listener) => {
  const key = thumbnailKey(entry, size);
  let job = jobs.get(key);
  if (!job) {
    job = { key, entry, size, listeners: new Set() };
    jobs.set(key, job);
    queue.push(job);
  }
  job.listeners.add(listener);
  pump();
  return () => job.listeners.delete(listener);
};
