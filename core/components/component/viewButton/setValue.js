import { Button, ContentTypeRender, Wrapper } from "nystem-components";
import app from "nystem";

const ViewButtonSetValue = ({ model, view, path }) => {
  const { getValue } = view;
  const value = getValue(model.field);
  const numeric = /^\d+$/.test(model.value);
  const getModelValue = () => {
    const modelValue = numeric ? Number(model.value) : app.insertVal(model.value, view, path);

    if (modelValue === "false") return false;
    if (modelValue === "undefined") return undefined;
    return modelValue;
  };

  const active = value === getModelValue() || (numeric && value === model.value);
  const setValue = () => view.setValue({ path: model.field, value: getModelValue() });

  if (model.item?.length)
    return (
      <Wrapper
        renderAs={model.renderAs}
        type={model.renderAs === "button" ? "button" : undefined}
        className={model.className}
        onClick={() => setValue()}
      >
        <ContentTypeRender path={path} items={model.item} />
      </Wrapper>
    );

  return (
    <Button
      type={active ? model.btnType : model.falseBtnType}
      aria-pressed={active}
      size={model.size}
      className={model.className}
      onClick={() => setValue()}
    >
      {value ? model.text : model.falseText || model.text}
    </Button>
  );
};

export default ViewButtonSetValue;
