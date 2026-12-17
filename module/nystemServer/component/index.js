import { Wrapper, Inserter, DragAndDropContext, SessionRole, ExtensionLogin, ExtensionView } from "nystem-components";
import React from "react";
import "./index.css";

const Index = () => (
  <DragAndDropContext>
    <SessionRole userrole="logged-out">
      <ExtensionView invert>
        <Inserter className="p-8 text-left" match="*" source="/adminUser/login" />
      </ExtensionView>
      <ExtensionView>
        <ExtensionLogin className="p-8" />
      </ExtensionView>
    </SessionRole>
    <SessionRole userrole="logged-in">
      <Inserter className="fixed top-0 z-50 w-full" match="*" source="/server/menu" exclude="/devtools.html" />
      <Inserter match="/devtools.html" source="/server/devtools" />
      <Inserter match="/workspace/*" />
      <Wrapper renderAs="main" className="h-full-minus mt-9 overflow-y-scroll">
        <Inserter match="/popup.html" source="/server/extension" />
        <Inserter match={["/", "/server/git/*"]} source="/server/overview" />
        <Inserter match="/menu" source="/settings/menu" />
        <Wrapper className="px-3">
          <Inserter match="/server/*" />
          <Inserter match="/host/*" />
          <Inserter match="/settings/*" />
        </Wrapper>
      </Wrapper>
    </SessionRole>
  </DragAndDropContext>
);
export default Index;
