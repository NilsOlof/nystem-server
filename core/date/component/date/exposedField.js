import { useEffect } from "react";
import { ContentTypeRender, useRouterQueryStore, useSearch, Wrapper } from "nystem-components";

const DateExposedField = ({ model, view, wrapper }) => {
  const id = model.saveId || `${model.id}${model.direction}`;
  const [value, setValue] = useRouterQueryStore(id, "int");
  const isTo = model.direction === "to";
  const toDate = isTo && value && new Date(value);

  if (toDate) toDate.setDate(toDate.getDate() + 1);

  useEffect(() => {
    const updateUrl = ({ id: changedId, value }) => {
      if (changedId === id) setValue(value[id]);
    };

    view.on("change", updateUrl);
    if (view.getValue(id) !== value) view.setValue({ path: id, value });

    return () => view.off("change", updateUrl);
  }, [id, setValue, value, view]);

  useSearch({ view, id: model.id, value: value && (isTo ? `<${toDate.getTime()}` : `>${value - 1}`) });

  const containerClass = model.className && !wrapper ? model.className.join(" ") : "";

  return (
    <Wrapper className={containerClass}>
      <ContentTypeRender items={[{ ...model, id, format: model.inputFormat || "input", dateType: ["date"] }]} />
    </Wrapper>
  );
};

export default DateExposedField;
