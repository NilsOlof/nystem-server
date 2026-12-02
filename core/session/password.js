import crypto from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const md5 = (text) => crypto.createHash("md5").update(text).digest("hex");
let encryptBlowfishEcbFallback;

let encryptPassword = (password, salt) => {
  const passwordHash = md5(password);

  try {
    const encrypt = crypto.createCipheriv("BF-ECB", salt, "");

    let hex = encrypt.update(passwordHash, "ascii", "hex");
    hex += encrypt.final("hex");
    return hex;
  } catch (e) {
    try {
      encryptBlowfishEcbFallback ||= require("./blowfish-ecb.cjs");
      return encryptBlowfishEcbFallback(passwordHash, salt);
    } catch (fallbackError) {
      console.log("crypto BF-ECB fallback missing", passwordHash, fallbackError);
      return passwordHash;
    }
  }
};
let checkPassword = (inPassword, bdPassword, salt) => bdPassword === encryptPassword(inPassword, salt);

export default async (app) => {
  try {
    const bcrypt = (await import(app.nodePath("bcryptjs"))).default;

    const encryptPasswordOld = encryptPassword;
    encryptPassword = (password) => bcrypt.hashSync(password, 12);

    checkPassword = (inPassword, bdPassword, salt) =>
      bcrypt.compareSync(inPassword, bdPassword) || (bdPassword === encryptPasswordOld(inPassword, salt) && "old");
  } catch (e) {
    console.log("no bcrypt module installed", e);
  }

  app.on("init", () => {
    app.database.on("init", ({ collection, contentType, db }) => {
      if (!contentType._features || contentType._features.indexOf("password") === -1) return;
      const passwordFields = contentType.item.filter((item) => item.type === "password").map((item) => item.id);
      if (!passwordFields.length) return;

      collection.on(["get", "search", "find"], 990, (query) => {
        if (!query.data) return;
        query.data = JSON.parse(JSON.stringify(query.data));
        for (const data of query.data instanceof Array ? query.data : [query.data])
          for (const id of passwordFields) delete data[id];
      });

      collection.on("save", ({ data, oldData = {}, session = {} }) => {
        if (!data) return;
        if (data.role === oldData.role && passwordFields.every((id) => data[id] === oldData[id])) return;
        if (session._id === data._id) return;

        app.session.logout(data);
      });

      collection.on("save", 990, (query) => {
        if (!query.data) return;

        const { _id } = query.data;
        if (!_id) query.data._id = app.uuid();
        for (const id of passwordFields) {
          if (_id) {
            if (typeof query.data[id] === "string" && query.data[id].length > 2) {
              if (query.data[id] !== query.oldData?.[id] && !query.passwordEncoded)
                query.data[id] = encryptPassword(query.data[id], _id);
            } else query.data[id] = query.oldData ? query.oldData[id] : "aa";
          } else query.data[id] = encryptPassword(query.data[id], query.data._id);
        }
      });

      collection.on("save", -1100, (query) => {
        if (!query.data) return;
        query.data = { ...query.data };
        for (const id of passwordFields) delete query.data[id];
      });

      let loginField = false;
      collection.contentType.item.forEach((item) => {
        if (["login", "email"].indexOf(item.id) !== -1) loginField = item.id;
      });
      if (!loginField) return;

      collection.checkPassword = (data) => collection.on("checkPassword", data);

      collection.on("checkPassword", async (data) => {
        const value = data.email || data.login;
        if (!value) return { ...data, error: "missing" };

        const query = await collection.find({ field: loginField, value, role: "super" });

        const user = query.data;
        if (!user) return { ...data, error: "missing" };
        if (!data.password) return { ...data, error: "password" };

        const valid = checkPassword(data.password, db.dbIndex[user._id][passwordFields[0]], user._id);

        if (valid === "old")
          await collection.save({ data: { ...user, [passwordFields[0]]: data.password }, role: "super" });

        return valid ? { ...data, user } : { ...data, error: "password" };
      });
    });
  });
};
