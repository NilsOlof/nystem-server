import app from "nystem";
import { Icon, Link, Wrapper } from "nystem-components";

const ViewButtonDeploy = ({ model, view }) => {
  const to = `/server/git/${view.id}`;
  const className = [...(model.className || []), "git-link h-8 w-8"];
  const icon = <Icon title="Git workspace" icon="code-branch" className={["h-4", "w-4"]} />;

  return window.location.protocol === "chrome-extension:" ? (
    <Wrapper
      renderAs="a"
      href={`http${app.settings.secure ? "s" : ""}://${app.settings.domain}${to}`}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
    >
      {icon}
    </Wrapper>
  ) : (
    <Link to={to} match={`${to}*`} className={className}>
      {icon}
    </Link>
  );
};

export default ViewButtonDeploy;
