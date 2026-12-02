import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import eventhandler from "../../core/client/eventhandler.js";

const flush = async () => {
  for (let index = 0; index < 60; index++) await Promise.resolve();
};

const mount = (t, propvalue) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const app = { settings: {}, session: {}, database: {} };
  const view = eventhandler()({ contentType: "image" });
  const states = [];
  const effects = [];
  let state = 0;
  let effect = 0;
  const useState = (initial) => {
    const index = state++;
    if (!(index in states)) states[index] = typeof initial === "function" ? initial() : initial;
    // Deliberately defer rendering: setting React state does not commit a render synchronously.
    return [
      states[index],
      (value) => {
        states[index] = value;
      },
    ];
  };
  const useEffect = (callback, dependencies) => {
    const index = effect++;
    if (effects[index]?.dependencies.every((value, index) => value === dependencies[index])) return;
    effects[index]?.cleanup?.();
    effects[index] = { callback, dependencies };
  };
  const source = readFileSync(new URL("../../contentType/component/contentType/view.js", import.meta.url), "utf8");
  const useValue = new Function(
    "useState",
    "useEffect",
    "app",
    `${source.slice(source.indexOf("const setValueAtPath ="), source.indexOf("const ContentTypeView ="))}\nreturn useValue;`,
  )(useState, useEffect, app);
  const searchSource = readFileSync(new URL("../component/database/search.js", import.meta.url), "utf8");
  const Search = new Function(
    "useEffect",
    "app",
    searchSource.replace(/import[^\n]+\n/g, "").replace("export default DatabaseSearch;", "return DatabaseSearch;"),
  )(useEffect, app);
  const image = JSON.parse(
    readFileSync(new URL("../../../module/travels/contentType/image.json", import.meta.url), "utf8"),
  );
  const model = image.views.find(({ name }) => name === "timeGallery").item[0];
  const searches = [];
  view.on("setSearch", -500, (search) => {
    searches.push(search);
  });
  const render = (propvalue) => {
    state = 0;
    effect = 0;
    useValue({ view, propvalue });
    Search({ view, model });
    // Child effects run before the parent view's effects.
    for (const effect of [...effects].reverse()) {
      if (!effect.callback) continue;
      effect.cleanup = effect.callback();
      delete effect.callback;
    }
  };
  const cleanup = () =>
    effects.forEach((effect) => {
      effect.cleanup?.();
      delete effect.cleanup;
    });
  t.after(cleanup);
  render(propvalue);
  return { view, searches, render, cleanup };
};

const trip = { startTime: 1700000000000, endTime: 1701000000000 };

test("trip media search has its dates on the first render", async (t) => {
  const { searches } = mount(t, trip);
  t.mock.timers.tick(0);
  await flush();
  assert.deepEqual(searches[0].filter.$and.slice(0, 2), [
    { _crdate: `>${trip.startTime - 1}` },
    { _crdate: `<${trip.endTime + 1}` },
  ]);
});

test("trip date changes update the search before React renders", async (t) => {
  const { view, searches } = mount(t, trip);
  t.mock.timers.tick(5);
  await flush();
  t.mock.timers.tick(1);
  await flush();
  const changed = view.setValue({ value: { ...trip, startTime: trip.startTime + 1000 } });
  await flush();
  t.mock.timers.tick(1);
  await changed;
  await flush();
  assert.equal(searches.at(-1).filter.$and[0]._crdate, `>${trip.startTime + 999}`);
  assert.equal(view.getValue("startTime"), trip.startTime + 1000);
});

test("editing a field before the prop change timer preserves the trip dates", async (t) => {
  const { view } = mount(t, trip);
  const changed = view.setValue({ path: "country", value: ["Sweden"] });
  await flush();
  t.mock.timers.tick(1);
  await changed;
  assert.deepEqual(view.getValue(), { ...trip, country: ["Sweden"] });
});

test("a new trip prop refreshes the search without waiting for another render", async (t) => {
  const { view, searches, render } = mount(t, trip);
  t.mock.timers.tick(5);
  await flush();
  render({ ...trip, endTime: trip.endTime + 2000 });
  t.mock.timers.tick(5);
  await flush();
  assert.equal(searches.at(-1).filter.$and[1]._crdate, `<${trip.endTime + 2001}`);
  assert.equal(view.getValue("endTime"), trip.endTime + 2000);
});

test("unmount cancels the initial search and removes its change listener", async (t) => {
  const { view, searches, cleanup } = mount(t, trip);
  cleanup();
  t.mock.timers.tick(5);
  await flush();
  assert.equal(searches.length, 0);
  view.getValue = () => trip.startTime + 1000;
  await view.event("change", { value: {} });
  assert.equal(searches.length, 0);
});
