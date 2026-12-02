import { useEffect } from "react";
import app from "nystem";

const ViewButtonAutoSave = ({ view, model }) => {
  const { delay = 200 } = model;

  useEffect(() => {
    let saveIds = [];
    let saveDelay = false;
    let saving = false;

    const saveToDb = async () => {
      if (saving) {
        saveDelay = setTimeout(saveToDb, delay);
        return;
      }
      saveDelay = false;
      saving = true;

      const { errors = [] } = await view.event("validate");
      if ((!saveIds.length && view.value._id) || errors.length) {
        saving = false;
        return;
      }

      const reduceById = (res, id) => ({ ...res, [id]: view.getValue(id) ?? null });

      const hasId = !!(view.value._id || view.id);
      const ids = saveIds;
      saveIds = [];

      const { data, error, id, redirectURL } = await app.database[view.contentType].save({
        data: hasId ? ids.reduce(reduceById, { _id: view.value._id || view.id }) : view.value,
        fields: hasId,
      });
      saving = false;

      if (error) {
        saveIds = [...new Set([...ids, ...saveIds])];
        view.event("error", error);
        return;
      }

      if (!view.value._id) {
        await view.setValue({ path: "_id", value: data?._id || id });
        if (model.redirectOnCreate && redirectURL) window.history.replaceState({}, "", redirectURL);
      }

      view.event("save", data);
    };

    const handleChange = ({ id, value }) => {
      if (id === "_id" || ((!value || value._id) && !id)) return;

      if (!id) saveIds = Object.keys(value);
      else {
        [id] = id.split(".");

        if (saveIds.includes(id)) return;
        saveIds.push(id);
      }
      if (!saveDelay) saveDelay = setTimeout(saveToDb, delay);
    };
    if (!view.value._id && Object.keys(view.value).length) saveDelay = setTimeout(saveToDb, delay);

    view.on("change", -2100, handleChange);
    return () => {
      view.off("change", handleChange);
      if (!saveDelay) return;
      clearTimeout(saveDelay);
      saveToDb();
    };
  }, [delay, view]);

  return null;
};
export default ViewButtonAutoSave;
