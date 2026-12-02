import authentication from "./authentication.js";

export default async (app) => {
  await authentication(app);
  await app.require("./session");
  await app.require("./password");
  await app.require("./access");
};
