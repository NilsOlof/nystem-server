import { useState, useEffect, useMemo } from "react";
import { getDiff } from "recursive-diff";
import app from "nystem";
import { Button, Wrapper } from "nystem-components";

const baseButtonStates = {
  default: { text: "Save", type: "secondary" },
  saving: { text: "Saving ...", type: "warning" },
  success: { text: "Saved", type: "success" },
  deleted: { text: "Undo delete", type: "warning" },
  deleting: { text: "Deleting ...", type: "warning" },
};

const ViewButtonInput = ({ view, model, value, location }) => {
  const { text, textBusy, btnType, btnTypeBusy } = model;

  const buttonStates = useMemo(
    () => ({
      ...baseButtonStates,
      default: { text: text || baseButtonStates.default.text, type: `${btnType || "secondary"}` },
      saving: { text: textBusy || baseButtonStates.saving.text, type: `${btnTypeBusy || "warning"}` },
    }),
    [btnType, btnTypeBusy, text, textBusy],
  );

  const [button, setButton] = useState("default");
  const [deletedValue, setDeletedValue] = useState(false);
  const [error, setError] = useState(false);
  const [savedTimer, setSavedTimer] = useState(false);
  const [activeKeySaveView, setActiveKeySaveView] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const inactivateKeySaveView = () => {
    setActiveKeySaveView(false);
  };
  const activateKeySaveView = () => {
    app.event("inactivateKeySaveView");
    setActiveKeySaveView(true);
  };
  const handleCancel = () => {
    if (view.event("cancel")) view.event("reload");
  };
  const handleDelete = async () => {
    if (model.deleteMessage && !confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }

    const deletedValue = app.clone(view.value);
    if (!(await view.event("delete"))) return;
    setDeletedValue(deletedValue);
    setButton("deleting");
    setError(false);
    try {
      const { data, error } = await app.database[view.contentType].delete({ id: deletedValue._id });
      if (error || !data) throw new Error(error || "Delete failed");
      setButton("deleted");
    } catch (error) {
      setError(error.message);
      setButton("default");
    }
  };

  useEffect(() => () => savedTimer && clearTimeout(savedTimer), [savedTimer]);

  useEffect(() => {
    const handleSubmit = async ({ errors = [], redirect } = {}) => {
      if (!["default", "deleted"].includes(button)) return;
      if (button === "deleted") await view.setValue({ value: deletedValue });

      if (!errors.length) ({ errors = [] } = await view.event("validate"));

      if (errors.length) {
        setError("Correct validation errors", errors);
        setSavedTimer(
          setTimeout(() => {
            setSavedTimer(false);
          }, 1000),
        );
        return;
      }
      setError(false);
      setButton("saving");

      const oldId = button === "deleted" ? deletedValue._id : view.value._id;
      const { data, error, redirectURL } = await app.database[view.contentType].save({
        data: button === "deleted" ? { ...deletedValue } : { ...value, _id: value._id || view.id },
        view: view.format,
      });

      if (app.settings.debug) console.log("zzave", { data, error }, value._id);

      if (error || !data) {
        setError(error || "Save failed");
        view.event("error", error || "Save failed");
        setButton(button);
        return;
      }

      const saved = await view.event("save", data);

      if (data !== false) {
        const diff = getDiff(saved, value);
        if (diff.length) await view.event("change", { value: saved });
      }

      if (redirectURL) window.history.replaceState({}, "", redirectURL);

      const { pathname } = window.location;

      if (data && oldId && oldId !== data._id) {
        window.history.replaceState({}, "", pathname.replace(`/${view.value._id}`, `/${data._id || ""}`));
        return;
      }

      if (!oldId || redirect) {
        view.setValue({ path: "_id", value: data._id });

        if (!model.noRedirect) {
          window.history.replaceState({}, "", `${model.redirectURL || pathname}/${data._id || ""}`);
          return;
        }
      }

      if (model.redirectURL) window.history.replaceState({}, "", model.redirectURL);

      if (!saved) return;

      if (model.clearOnSave) {
        await view.setValue({ value: {} });
        await view.event("clearOnSave");
      }

      setDeletedValue(false);
      setButton("success");

      if (model.backOnSave) setTimeout(() => window.history.go(-1), 50);
      else
        setSavedTimer(
          setTimeout(() => {
            setButton("default");
            setSavedTimer(false);
          }, 1000),
        );
    };

    const handleKeySave = () => {
      if (activeKeySaveView) handleSubmit();
    };

    view.on("submit", handleSubmit);
    app.on("keypressSaveEvent", handleKeySave);
    app.on("inactivateKeySaveView", inactivateKeySaveView);
    view.on("change", activateKeySaveView);

    return () => {
      view.off("submit", handleSubmit);
      view.off("change", activateKeySaveView);
      app.off("keypressSaveEvent", handleKeySave);
      app.off("inactivateKeySaveView", inactivateKeySaveView);
    };
  }, [activeKeySaveView, button, deletedValue, model, value, view]);

  if (model.sendOnly)
    return (
      <>
        <Button
          className={model.className}
          size={model.size}
          onClick={() => view.event("submit")}
          type={buttonStates[button].type}
        >
          {app.t(buttonStates[button].text)}
        </Button>
        {error && <Wrapper className={`red py-2 px-1 ${savedTimer ? "font-bold" : ""}`}>{error}</Wrapper>}
      </>
    );

  return (
    <>
      <Wrapper className={model.className}>
        <Button size={model.size} onClick={() => view.event("submit")} type={buttonStates[button].type}>
          {app.t(buttonStates[button].text)}
        </Button>
        {button === "default" && !model.sendOnly && view.value._id && (
          <>
            <Button size={model.size} onClick={handleCancel} type="warning">
              {app.t("Cancel")}
            </Button>
            {!model.noDelete && (
              <Button size={model.size} onClick={handleDelete} onBlur={() => setConfirmingDelete(false)} type="danger">
                {app.t(confirmingDelete ? model.deleteMessage : "Delete")}
              </Button>
            )}
          </>
        )}
        {error && <Wrapper className={`red py-2 px-1 ${savedTimer ? "font-bold" : ""}`}>{error}</Wrapper>}
      </Wrapper>
    </>
  );
};

export default ViewButtonInput;
