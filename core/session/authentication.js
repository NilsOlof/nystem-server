import { createHash, randomBytes } from "node:crypto";

export default async (app) => {
  const { TOTP, Secret } = await import(app.nodePath("otpauth"));
  const {
    generateRegistrationOptions,
    verifyRegistrationResponse,
    generateAuthenticationOptions,
    verifyAuthenticationResponse,
  } = await import(app.nodePath("@simplewebauthn/server"));

  const passwordField = (contentType) =>
    app.contentType[contentType]?.item.find((item) => item.type === "password" && item.id === "password");
  const hash = (code) => createHash("sha256").update(code).digest("hex");

  app.on("init", -200, () => {
    const storage = app.debounceStorageFile(`${app.__dirname}/data/db/authenticationStore`, {}, { mode: 0o600 });
    const accounts = storage.get();
    const pending = new Map();
    const failures = new Map();
    const passkeyUsers = new WeakSet();
    let saving = Promise.resolve();

    const persist = () => {
      saving = saving.then(() => storage.saveFile());
      return saving;
    };

    const attempt = (key) => {
      const recent = (failures.get(key) || []).filter((time) => time > Date.now() - 15 * 60 * 1000);
      if (recent.length >= 20) return;
      const time = Date.now();
      failures.set(key, [...recent, time]);
      return () => {
        const times = failures.get(key);
        times.splice(times.indexOf(time), 1);
      };
    };

    const originSettings = (origin) => {
      if (typeof origin !== "string" || !/^https?:\/\/[^/]+$/.test(origin)) return;
      const url = URL.parse(origin);
      if (!url || ![app.settings.client.domain, ...(app.settings.passkeyDomains || [])].includes(url.host)) return;
      if (url.protocol !== "https:" && url.hostname !== "localhost" && !url.hostname.endsWith(".localhost")) return;
      return { origin: url.origin, rpID: url.hostname };
    };

    const verifyCode = (account, authenticatorCode) => {
      if (typeof authenticatorCode !== "string" || !account?.authenticator) return false;
      authenticatorCode = authenticatorCode.replace(/[\s-]/g, "").toLowerCase();
      if (/^\d{6}$/.test(authenticatorCode)) {
        const timestamp = Date.now();
        const delta = new TOTP({ secret: Secret.fromBase32(account.authenticator.secret) }).validate({
          token: authenticatorCode,
          window: 1,
          timestamp,
        });
        const counter = Math.floor(timestamp / 30000) + delta;
        if (delta === null || counter <= account.authenticator.counter) return false;
        account.authenticator.counter = counter;
      } else {
        if (!/^[a-f0-9]{16}$/.test(authenticatorCode)) return false;
        const index = account.authenticator.recoveryCodes.indexOf(hash(authenticatorCode));
        if (index === -1) return false;
        account.authenticator.recoveryCodes.splice(index, 1);
      }
      return true;
    };

    app.session.on("login", 1000, async (query) => {
      if (!query.user) return;
      if (passkeyUsers.has(query.user)) {
        passkeyUsers.delete(query.user);
        return;
      }
      if (!accounts[query.contentType]?.[query.user._id]?.authenticator) {
        const field = passwordField(query.contentType);
        if (app.settings.requireSecondFactor && (field?.authenticator || field?.passkey)) {
          query.user = false;
          query.error = "secondfactor";
        }
        return;
      }
      const release = attempt(`${query.contentType}:${query.user._id}`);
      if (!release) {
        query.user = false;
        query.error = "toomany";
        return;
      }
      const account = accounts[query.contentType][query.user._id];
      const before = structuredClone(account.authenticator);
      if (verifyCode(account, query.data?.authenticatorCode)) {
        release();
        if ((await persist()) || before.recoveryCodes.length === account.authenticator.recoveryCodes.length) return;
        account.authenticator = before;
        query.user = false;
        query.error = "unavailable";
        return;
      }
      query.user = false;
      query.error = "authenticator";
    });

    app.session.on("allowAutologin", (query) => {
      if (accounts[query.contentType]?.[query.user._id]?.authenticator) query.allowed = false;
    });

    app.connection.on("disconnect", (id) => pending.delete(id));
    setInterval(() => {
      for (const [id, value] of pending) if (value.expires < Date.now()) pending.delete(id);
      for (const [key, times] of failures) if (times.at(-1) < Date.now() - 15 * 60 * 1000) failures.delete(key);
    }, 60000).unref();

    app.connection.on("passkeyOptions", async (query) => {
      const response = { type: query.type, callbackClient: query.callbackClient };
      const settings = originSettings(query.origin);
      if (!passwordField(query.contentType)?.passkey || !settings)
        return { ...response, error: "Passkeys unavailable" };
      const options = await generateAuthenticationOptions({ rpID: settings.rpID, userVerification: "required" });
      pending.set(query.id, {
        ...settings,
        action: "login",
        contentType: query.contentType,
        challenge: options.challenge,
        expires: Date.now() + 5 * 60 * 1000,
      });
      return { ...response, options };
    });

    app.session.on("authenticatePasskey", async (query) => {
      const challenge = pending.get(query.id);
      pending.delete(query.id);
      if (
        !passwordField(query.contentType)?.passkey ||
        challenge?.action !== "login" ||
        challenge.contentType !== query.contentType ||
        challenge.expires < Date.now()
      )
        return { error: "password" };
      const entry = Object.entries(accounts[query.contentType] || {}).find(([, account]) =>
        account.passkeys?.some((passkey) => passkey.id === query.passkey.id && passkey.rpID === challenge.rpID),
      );
      if (!entry) return { error: "password" };
      const passkey = entry[1].passkeys.find((passkey) => passkey.id === query.passkey.id);
      const verification = await verifyAuthenticationResponse({
        response: query.passkey,
        expectedChallenge: challenge.challenge,
        expectedOrigin: challenge.origin,
        expectedRPID: challenge.rpID,
        requireUserVerification: true,
        credential: { ...passkey, publicKey: new Uint8Array(Buffer.from(passkey.publicKey, "base64url")) },
      }).catch(() => ({ verified: false }));
      if (!verification.verified) return { error: "password" };
      const { data: user } = await app.database[query.contentType].get({ id: entry[0], role: "super" });
      if (!user) return { error: "password" };
      passkey.counter = verification.authenticationInfo.newCounter;
      await persist();
      passkeyUsers.add(user);
      return { user };
    });

    app.connection.on("accountSecurity", async (query) => {
      const response = { type: query.type, callbackClient: query.callbackClient };
      await app.session.add(query);
      const { session } = query;
      if (!session || session.contentType !== query.contentType) return { ...response, error: "Sign in first" };
      const field = passwordField(session.contentType);
      if (!field?.authenticator && !field?.passkey) return { ...response, error: "Account security is not enabled" };
      let account = accounts[session.contentType]?.[session._id] || {};
      const before = structuredClone(accounts[session.contentType]?.[session._id]);
      const restore = () => {
        accounts[session.contentType] ||= {};
        if (before) accounts[session.contentType][session._id] = before;
        else delete accounts[session.contentType][session._id];
        delete response.recoveryCodes;
        return { ...response, error: "Saving the security settings failed, try again" };
      };
      if (query.action === "status")
        return {
          ...response,
          authenticator: !!account.authenticator,
          passkeys: (account.passkeys || []).map(({ id, rpID }) => ({ id, rpID })),
        };
      const release = attempt(`${session.contentType}:${session._id}`);
      if (!release) return { ...response, error: "Too many attempts, try later" };

      if (query.action === "passkeyError") {
        const challenge = pending.get(query.id);
        pending.delete(query.id);
        if (
          challenge?.action !== "register" ||
          challenge.sessionid !== session.sessionid ||
          challenge.expires < Date.now()
        )
          return { ...response, error: "Passkey setup expired, start again" };
        console.error(
          "session: Passkey setup failed",
          Object.fromEntries(
            ["name", "code", "message", "cause"]
              .filter((key) => typeof query.error?.[key] === "string")
              .map((key) => [key, query.error[key].slice(0, 1000)]),
          ),
        );
        release();
        return { ...response, success: true };
      }

      if (query.action === "registerPasskey") {
        const challenge = pending.get(query.id);
        pending.delete(query.id);
        if (
          !field.passkey ||
          challenge?.action !== "register" ||
          challenge.sessionid !== session.sessionid ||
          challenge.expires < Date.now()
        )
          return { ...response, error: "Passkey setup expired, start again" };
        const verification = await verifyRegistrationResponse({
          response: query.passkey,
          expectedChallenge: challenge.challenge,
          expectedOrigin: challenge.origin,
          expectedRPID: challenge.rpID,
          requireUserVerification: true,
        }).catch(() => ({ verified: false }));
        if (!verification.verified) return { ...response, error: "Passkey verification failed" };
        account = accounts[session.contentType]?.[session._id] || account;
        const { credential } = verification.registrationInfo;
        if (
          Object.values(accounts[session.contentType] || {}).some((account) =>
            account.passkeys?.some((passkey) => passkey.id === credential.id),
          )
        )
          return { ...response, error: "Passkey is already registered" };
        account.passkeys = [
          ...(account.passkeys || []),
          { ...credential, publicKey: Buffer.from(credential.publicKey).toString("base64url"), rpID: challenge.rpID },
        ];
      } else {
        if (typeof query.password !== "string" || !query.password || query.password.length > 1024)
          return { ...response, error: "Enter your current password" };
        const { data: user } = await app.database[session.contentType].get({ id: session._id, role: "super" });
        if (!user) return { ...response, error: "Account not found" };
        const { error } = await app.database[session.contentType].event("checkPassword", {
          login: user.login,
          email: user.email,
          password: query.password,
        });
        if (error) return { ...response, error: "Wrong password" };

        if (query.action === "enableAuthenticator") {
          const challenge = pending.get(query.id);
          if (
            !field.authenticator ||
            account.authenticator ||
            challenge?.action !== "authenticator" ||
            challenge.sessionid !== session.sessionid ||
            challenge.expires < Date.now()
          )
            return { ...response, error: "Authenticator setup expired, start again" };
          const recoveryCodes = Array.from({ length: 10 }, () => randomBytes(8).toString("hex"));
          const authenticator = { secret: challenge.secret, counter: -1, recoveryCodes: recoveryCodes.map(hash) };
          if (!verifyCode({ authenticator }, query.authenticatorCode))
            return { ...response, error: "Wrong authenticator code" };
          pending.delete(query.id);
          account.authenticator = authenticator;
          response.recoveryCodes = recoveryCodes;
        } else {
          if (account.authenticator) {
            if (!verifyCode(account, query.authenticatorCode))
              return { ...response, error: "Enter a new authenticator code or an unused recovery code" };
            if (!(await persist())) return restore();
          }

          if (query.action === "setupAuthenticator" && field.authenticator && !account.authenticator) {
            const totp = new TOTP({ issuer: app.settings.client.name, label: user.email || user.login });
            pending.set(query.id, {
              action: "authenticator",
              sessionid: session.sessionid,
              secret: totp.secret.base32,
              expires: Date.now() + 10 * 60 * 1000,
            });
            release();
            return { ...response, secret: totp.secret.base32, uri: totp.toString() };
          }
          const remaining =
            query.action === "disableAuthenticator"
              ? account.passkeys?.length
              : query.action !== "removePasskey" ||
                account.authenticator ||
                account.passkeys?.some((passkey) => passkey.id !== query.passkeyId);
          if (app.settings.requireSecondFactor && !remaining)
            return { ...response, error: "Add another sign-in method before removing this one" };
          if (query.action === "disableAuthenticator" && field.authenticator) delete account.authenticator;
          else if (query.action === "passkeyOptions" && field.passkey) {
            const settings = originSettings(query.origin);
            if (!settings) return { ...response, error: "Passkeys require HTTPS or localhost on the configured site" };
            const options = await generateRegistrationOptions({
              rpName: app.settings.client.name,
              rpID: settings.rpID,
              userID: new Uint8Array(createHash("sha256").update(`${session.contentType}:${session._id}`).digest()),
              userName: user.email || user.login,
              attestationType: "none",
              authenticatorSelection: { residentKey: "required", userVerification: "required" },
              excludeCredentials: (account.passkeys || []).filter((passkey) => passkey.rpID === settings.rpID),
            });
            pending.set(query.id, {
              ...settings,
              action: "register",
              sessionid: session.sessionid,
              challenge: options.challenge,
              expires: Date.now() + 5 * 60 * 1000,
            });
            release();
            return { ...response, options };
          } else if (query.action === "removePasskey" && field.passkey)
            account.passkeys = (account.passkeys || []).filter((passkey) => passkey.id !== query.passkeyId);
          else return { ...response, error: "Unknown security action" };
        }
      }

      accounts[session.contentType] ||= {};
      accounts[session.contentType][session._id] = account;
      const saved = await persist();
      release();
      if (!saved) return restore();
      return { ...response, success: true };
    });
  });
};
