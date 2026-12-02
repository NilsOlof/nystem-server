import { useEffect, useState } from "react";

const DatabaseBaseViewSearch = ({ view }) => {
  const [baseFilter, setBaseFilter] = useState({});

  useEffect(() => {
    const updateSearch = ({ filter }) => {
      setBaseFilter(filter);
    };
    view.baseView.on("search", -100, updateSearch);
    view.baseView.event("getSearch").then(updateSearch);
    return () => {
      view.baseView.off("search", updateSearch);
    };
  }, [view]);

  useEffect(() => {
    if (!baseFilter) return;

    const onSearch = (search) => ({ ...search, filter: baseFilter });

    view.on("setSearch", 10, onSearch);
    view.event("setSearch");
    return () => {
      view.off("setSearch", onSearch);
    };
  }, [baseFilter, view]);

  return null;
};

export default DatabaseBaseViewSearch;
