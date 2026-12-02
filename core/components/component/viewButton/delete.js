import { useState } from "react";
import app from "nystem";
import { Button } from "nystem-components";

const ViewButtonDelete = ({ view, model }) => {
  const { className, size, btnType, deletedText } = model;
  const [text, setText] = useState(model.text);
  const [confirming, setConfirming] = useState(false);

  const handleDelete = (event) => {
    if (model.stopPropagation) event.stopPropagation();
    if (model.deleteMessage && !confirming) {
      setConfirming(true);
      return;
    }

    if (view.event("delete"))
      app.database[view.contentType]
        .delete({ id: view.value._id })
        .then(() =>
          model.redirectURL ? window.history.replaceState({}, "", model.redirectURL) : setText(deletedText),
        );
  };

  return (
    <Button
      className={className}
      size={size}
      onMouseDown={(event) => {
        if (model.stopPropagation) event.stopPropagation();
      }}
      onClick={handleDelete}
      onBlur={() => setConfirming(false)}
      type={btnType}
    >
      {app.t(confirming ? model.deleteMessage : text || "Delete")}
    </Button>
  );
};

export default ViewButtonDelete;
