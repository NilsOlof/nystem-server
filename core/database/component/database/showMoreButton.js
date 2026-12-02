import { useContext, useState, useEffect, useRef } from "react";
import { Button, DatabaseSearchContext } from "nystem-components";

const DatabaseShowMoreButton = ({ model, view }) => {
  const { search } = useContext(DatabaseSearchContext);
  const [count, setCount] = useState();
  const ref = useRef(null);
  const hasMore = search.count < search.searchTotal;
  const nextCount = search.count + parseInt(model.amount, 10);

  useEffect(() => {
    if (!count) return;

    const onSearch = (search) => ({ ...search, count });
    view.on("setSearch", onSearch);
    view.event("setSearch");
    return () => {
      view.off("setSearch", onSearch);
    };
  }, [count, view]);

  useEffect(() => {
    if (!model.auto || !hasMore || search.count < count) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setCount(nextCount);
      },
      { rootMargin: "0px 0px 320px 0px" },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [count, hasMore, model.auto, nextCount, search.count]);

  if (!hasMore) return null;

  return (
    <Button
      ref={ref}
      className={model.className}
      type="lsdkfh"
      onClick={() => {
        setCount(nextCount);
      }}
    >
      {model.text}
    </Button>
  );
};

export default DatabaseShowMoreButton;
