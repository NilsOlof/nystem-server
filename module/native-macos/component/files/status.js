import { useContext } from "react";
import { Wrapper } from "nystem-components";
import { FilesContext } from "../../client/workspace";
import PhotosDateRange from "../photos/dateRange";

const FilesStatus = ({ model }) => {
  const { library, period, rows, entries, visible, selection } = useContext(FilesContext);
  return (
    <Wrapper renderAs="span" className={model.className}>
      {`${rows.length} ${rows.length === 1 ? "item" : "items"}${selection.length ? ` · ${selection.length} selected` : ""}`}
      {library && period === "all" && <PhotosDateRange entries={entries.slice(...visible)} />}
    </Wrapper>
  );
};

export default FilesStatus;
