import app from "nystem";
import { Wrapper } from "nystem-components";

const ExtensionLogin = ({ className }) => (
  <Wrapper className={className}>
    <Wrapper
      renderAs="a"
      href={window.chrome.runtime.getManifest().homepage_url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-block rounded bg-blue-600 px-4 py-2 text-white shadow-sm hover:bg-blue-700"
    >
      {app.t("Log in")}
    </Wrapper>
  </Wrapper>
);

export default ExtensionLogin;
