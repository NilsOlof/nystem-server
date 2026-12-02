import { useEffect, useRef, useState } from "react";
import app from "nystem";
import { ContentTypeRender, ContentTypeView, Icon, InputWrapper, Wrapper } from "nystem-components";

const ReferenceInputDropdown = ({ model, view, value = [], setValue, path }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef();
  value = value instanceof Array ? value : [value];

  useEffect(() => {
    if (!open) return;
    const close = (event) => !ref.current.contains(event.target) && setOpen(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  return (
    <InputWrapper model={{ ...model, classNameInput: undefined }}>
      <Wrapper ref={ref} className="relative" onKeyDown={(event) => event.key === "Escape" && setOpen(false)}>
        <Wrapper
          className={["flex", "items-center", "gap-2", model.classNameInput]}
          onClick={() => !model.disabled && setOpen(!open)}
        >
          {model.header?.length ? (
            <ContentTypeRender path={path} items={model.header} />
          ) : value.length ? (
            value.map((id) => (
              <ContentTypeView
                key={id}
                noForm
                contentType={model.source}
                baseView={view}
                format={model.renderFormat || "view"}
                id={id}
                params={view.params}
              />
            ))
          ) : (
            <Wrapper renderAs="span" className="flex-1">
              {app.t(model.placeholder)}
            </Wrapper>
          )}
          <button
            type="button"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-label={app.t(model.text)}
            disabled={model.disabled}
            className="ml-auto p-1"
          >
            <Icon icon="chevron-down" aria-hidden="true" className="h-3 w-3" />
          </button>
        </Wrapper>
        {open && (
          <Wrapper className={["absolute", "z-30", "mt-1", "w-max", "min-w-full", model.classNameSelect]}>
            <ContentTypeView
              contentType={model.source}
              baseView={view}
              format={model.renderFormatSelect}
              value={{ exclude: value, searchVal: "" }}
              onReference={({ event, value: item }) => {
                if (event !== "referenceAdd") return;
                setValue(model.limit === 1 || model.limit === "1" ? item._id : [...value, item._id]);
                setOpen(false);
              }}
            />
          </Wrapper>
        )}
      </Wrapper>
    </InputWrapper>
  );
};
export default ReferenceInputDropdown;
