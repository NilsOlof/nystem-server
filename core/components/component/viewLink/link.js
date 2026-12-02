import app from "nystem";
import { Link, Icon, ContentTypeRender } from "nystem-components";

const ViewLinkLink = ({ model = {}, view = {}, path }) => {
  const className = model.className ? model.className.join(" ") : "";

  const href = model.href && view.id ? model.href.replace("{id}", view.id) : model.href;

  if (model.blank) {
    return (
      <a className={className} href={href} rel="noopener noreferrer" target="_blank">
        {app.t(model.text)}
      </a>
    );
  }

  if (model.renderType === "icon") {
    return (
      <Link to={href} match={model.match} type="link">
        <Icon icon={model.text} className={className} />
      </Link>
    );
  }

  return (
    <Link className={className} to={href} match={model.match} type="link">
      {model.item ? <ContentTypeRender path={path} items={model.item} /> : app.t(model.text)}
    </Link>
  );
};

export default ViewLinkLink;
