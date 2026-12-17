import { ContentTypeRender } from "nystem-components";
import { isAvailable } from "../../client/workspace";

const WorkspaceAvailable = ({ model, path }) =>
  isAvailable() ? <ContentTypeRender path={path} items={model.item} /> : null;

export default WorkspaceAvailable;
