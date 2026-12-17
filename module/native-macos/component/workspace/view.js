import { useEffect, useState } from "react";
import app from "nystem";
import { ContentTypeRender, Wrapper } from "nystem-components";
import { WorkspaceContext, call, isAvailable } from "../../client/workspace";

const WorkspaceView = ({ model, path }) => {
  const [config, setConfig] = useState();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isAvailable()) return;
    let active = true;
    const updateConfig = (values) => active && setConfig((config) => ({ ...config, ...values }));
    const fail = (error) => active && setError(error.message);
    const volumesChanged = () => call("volumes").then((volumes) => updateConfig({ volumes }), fail);
    call("bootstrap").then(updateConfig, fail);
    window.addEventListener("volumesChanged", volumesChanged);
    return () => {
      active = false;
      window.removeEventListener("volumesChanged", volumesChanged);
      call("close");
    };
  }, []);

  const run = async (action) => {
    setError("");
    try {
      return await action();
    } catch (error) {
      setError(error.message);
    }
  };

  if (!isAvailable())
    return <p className="p-6 text-gray-400">{app.t("This page is only available in the Nystem server Mac app.")}</p>;
  if (!config) return error && <p className="p-6 text-red-300">{error}</p>;

  return (
    <WorkspaceContext.Provider
      value={{ config, error, run, updateConfig: (values) => setConfig((config) => ({ ...config, ...values })) }}
    >
      <Wrapper className={model.className}>
        <ContentTypeRender path={path} items={model.item} />
      </Wrapper>
    </WorkspaceContext.Provider>
  );
};

export default WorkspaceView;
