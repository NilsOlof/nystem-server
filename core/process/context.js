import fs from "fs-extra";
import { randomUUID } from "node:crypto";
import addEventHandler from "../../core/core/client/eventhandler.js";
import waitInLine from "../../core/core/client/waitInLine.js";

export default ({ __dirname, settings = {} }) => {
  const addeventhandler = addEventHandler(settings.eventTimeOutError);
  return addeventhandler({
    __dirname,
    settings,
    debug: settings.debug,
    fs,
    addeventhandler,
    waitInLine,
    uuid: () => randomUUID().replace(/-/g, ""),
    delay: (delay) => new Promise((resolve) => setTimeout(resolve, delay)),
  });
};
