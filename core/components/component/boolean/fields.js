import { Wrapper, ContentTypeRender } from "nystem-components";

const BooleanFields = ({ setValue, model, value, path = "" }) => {
  const { itemTrue, itemFalse, className } = model;

  return (
    <Wrapper
      renderAs={model.renderAs}
      type={model.renderAs === "button" ? "button" : undefined}
      aria-pressed={model.renderAs === "button" ? Boolean(value) : undefined}
      className={className}
      onClick={model.noOnClick ? undefined : () => setValue(!value)}
    >
      <ContentTypeRender path={path.replace(model.id, "")} items={value ? itemTrue : itemFalse} />
    </Wrapper>
  );
};

export default BooleanFields;
