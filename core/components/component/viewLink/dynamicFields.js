import { Link, ContentTypeRender, Wrapper } from "nystem-components";

const ViewLinkDynamicFields = ({ view, path, model }) => {
  const insertVal = (val) => {
    if (!val) return val;
    return val.replace(/\{([a-z_.0-9]+)\}/gim, (str, p1) => {
      if (p1 === "id") return view.id;

      if (p1.indexOf("params.") === 0) return view.params[p1.replace("params.", "")];

      if (p1.indexOf("baseView.") !== 0) return view.getValue(p1.replace("..", path));

      p1 = p1.replace("baseView.", "");
      return view.baseView.getValue(p1.replace("..", path));
    });
  };

  const { className, exact, match, item, href } = model;

  let url = insertVal(href);
  if (url && !url.startsWith("/") && !url.startsWith("http")) url = `/${url}`;
  if (url && url.startsWith("http"))
    return (
      <Wrapper renderAs="a" href={url} rel="noopener noreferrer" target="_blank" className={className}>
        <ContentTypeRender path={path} items={item} />
      </Wrapper>
    );

  return (
    <Link
      className={className}
      to={url}
      match={Array.isArray(match) ? match.map(insertVal) : insertVal(match)}
      exact={exact}
      addSearch={model.addSearch}
    >
      <ContentTypeRender path={path} items={item} />
    </Link>
  );
};
export default ViewLinkDynamicFields;
