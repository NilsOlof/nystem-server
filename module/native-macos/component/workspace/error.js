import { useContext } from "react";
import { Wrapper } from "nystem-components";
import { WorkspaceContext } from "../../client/workspace";

const WorkspaceError = ({ model }) => {
  const { error } = useContext(WorkspaceContext);
  return error ? (
    <Wrapper role="alert" className={model.className}>
      {error}
    </Wrapper>
  ) : null;
};

export default WorkspaceError;
