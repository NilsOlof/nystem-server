export default async (app) => {
  const { fs } = app;
  const stringify =
    app.debug && !app.settings.spacelessDb
      ? (data) => JSON.stringify(data, null, "\t")
      : (data) => JSON.stringify(data);

  app.debounceStorageFile = (path, deFaultVal, options) => {
    let delayTimer3 = false;
    let delayTimer30 = false;
    fs.ensureDir(path.split("/").slice(0, -1).join("/"));

    const load = (path) => {
      if (!fs.existsSync(path)) return false;
      const stTime = performance.now();
      try {
        const data = JSON.parse(fs.readFileSync(path, "utf8"));
        console.log(`load ${path} ${(performance.now() - stTime).toFixed(2)}ms`);
        return data;
      } catch (error) {
        console.error(`[database] Loading ${path} failed`, error);
        return false;
      }
    };

    let data = load(`${path}.json`) || load(`${path}Temp.json`) || load(`${path}Old.json`) || deFaultVal;

    let writing = Promise.resolve();
    const saveFile = () => {
      clearTimeout(delayTimer3);
      clearTimeout(delayTimer30);
      delayTimer3 = false;
      delayTimer30 = false;

      writing = writing
        .then(async () => {
          const stTime = performance.now();

          const stTimePost = performance.now();

          await fs.writeFile(`${path}Temp.json`, stringify(data), options);
          await app.fs.rename(`${path}Temp.json`, `${path}.json`);

          console.log(
            `Save ${path} ${data.length} ${(stTimePost - stTime).toFixed(2)}ms ${(
              performance.now() - stTimePost
            ).toFixed(2)}ms`,
          );
          return true;
        })
        .catch(async (error) => {
          console.error(`[database] Saving ${path} failed`, error);
          await app.fs
            .remove(`${path}Temp.json`)
            .catch((removeError) => console.error(`[database] Removing ${path}Temp.json failed`, removeError));
          if (!delayTimer30) delayTimer30 = setTimeout(saveFile, 30000);
          return false;
        });
      return writing;
    };
    app.on("exit", -50, async () => {
      if (delayTimer30 || delayTimer3) await saveFile();
      await writing;
    });

    const save = () => {
      if (delayTimer30) clearTimeout(delayTimer3);
      else {
        delayTimer3 = setTimeout(saveFile, 3000);
        delayTimer30 = setTimeout(saveFile, 30000);
      }
    };
    return { get: () => data, save, delete: save, saveFile };
  };
};
