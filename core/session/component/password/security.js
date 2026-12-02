import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import app from "nystem";
import { Button, PasswordInput, TextInput } from "nystem-components";

const PasswordSecurity = ({ model, view }) => {
  const [status, setStatus] = useState();
  const [password, setPassword] = useState("");
  const [authenticatorCode, setAuthenticatorCode] = useState("");
  const [setup, setSetup] = useState();
  const [recoveryCodes, setRecoveryCodes] = useState();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!model.authenticator && !model.passkey) return;
    let active = true;
    app.connection.emit({ type: "accountSecurity", contentType: view.contentType, action: "status" }).then((data) => {
      if (!active) return;
      if (data.error) setError(data.error);
      else setStatus(data);
    });
    return () => {
      active = false;
    };
  }, [view.contentType, model.authenticator, model.passkey]);

  const refreshStatus = async () => {
    const data = await app.connection.emit({
      type: "accountSecurity",
      contentType: view.contentType,
      action: "status",
    });
    if (data.error) setError(data.error);
    else setStatus(data);
  };

  const update = async (action, passkeyId) => {
    if (busy) return;
    setBusy(true);
    setError("");
    const response = await app.connection.emit({
      type: "accountSecurity",
      contentType: view.contentType,
      action,
      password,
      authenticatorCode,
      passkeyId,
      origin: window.location.origin,
    });
    if (response.error) setError(response.error);
    else if (response.secret) setSetup(response);
    else if (response.options) {
      const { startRegistration } = await import("@simplewebauthn/browser");
      const result = await startRegistration({ optionsJSON: response.options }).then(
        async (passkey) =>
          app.connection.emit({
            type: "accountSecurity",
            contentType: view.contentType,
            action: "registerPasskey",
            passkey,
          }),
        async (error) => {
          console.error("session: Passkey setup failed", error);
          await app.connection.emit({
            type: "accountSecurity",
            contentType: view.contentType,
            action: "passkeyError",
            error: { name: error.name, code: error.code, message: error.message, cause: error.cause?.message },
          });
          return { error: `Passkey setup failed: ${error.code || error.name}: ${error.message}` };
        },
      );
      if (result.error) setError(result.error);
      else {
        setPassword("");
        setAuthenticatorCode("");
        await refreshStatus();
      }
    } else if (response.success) {
      setSetup(undefined);
      setRecoveryCodes(response.recoveryCodes);
      setPassword("");
      setAuthenticatorCode("");
      await refreshStatus();
    }
    setBusy(false);
  };

  if (!model.authenticator && !model.passkey) return null;

  return (
    <div className="w-full max-w-2xl space-y-5 text-sm">
      {error && (
        <p role="alert" className="rounded-lg border border-red-800 bg-red-950/30 px-4 py-3 text-red-400">
          {app.t(error)}
        </p>
      )}
      {status && (
        <>
          <div className="space-y-4 rounded-xl border border-gray-700 bg-gray-900/40 p-5 sm:p-6">
            <PasswordInput
              model={{
                text: "Current password",
                floatlabel: true,
                classNameLabel: ["mb-2 block text-sm font-medium"],
                classNameInput: ["w-full"],
              }}
              value={password}
              setValue={setPassword}
            />
            <p className="text-sm text-gray-400">{app.t("Enter your current password to manage account security.")}</p>
            {status.authenticator && (
              <TextInput
                model={{
                  text: "Authenticator or recovery code",
                  mandatory: false,
                  floatlabel: true,
                  classNameLabel: ["mb-2 block text-sm font-medium"],
                  classNameInput: ["w-full min-w-0"],
                }}
                value={authenticatorCode}
                setValue={setAuthenticatorCode}
              />
            )}
          </div>
          {model.authenticator && (
            <section className="space-y-5 rounded-xl border border-gray-700 bg-gray-900/40 p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-semibold">{app.t("Authenticator app")}</h2>
                <span
                  className={`rounded-full px-3 py-1 text-xs font-medium ${status.authenticator ? "bg-green-950 text-green-300" : "bg-gray-800 text-gray-300"}`}
                >
                  {app.t(status.authenticator ? "Enabled" : "Not enabled")}
                </span>
              </div>
              {setup && (
                <div className="space-y-5">
                  <p className="text-gray-400">
                    {app.t("Scan the QR code with your authenticator app, then enter its six-digit code below.")}
                  </p>
                  <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
                    <QRCodeSVG
                      value={setup.uri}
                      size={192}
                      marginSize={4}
                      title={app.t("Authenticator setup QR code")}
                      className="h-auto max-w-full shrink-0 rounded-lg"
                    />
                    <div className="min-w-0 space-y-3">
                      <p className="text-xs font-medium text-gray-400">{app.t("Manual setup key")}</p>
                      <code className="block break-all rounded-lg border border-gray-700 bg-gray-950 p-3 font-mono text-sm leading-relaxed select-all">
                        {setup.secret}
                      </code>
                      <a
                        href={setup.uri}
                        className="inline-block text-sm text-blue-400 underline underline-offset-4 hover:text-blue-300"
                      >
                        {app.t("Open in authenticator app")}
                      </a>
                    </div>
                  </div>
                  {!status.authenticator && (
                    <TextInput
                      model={{
                        text: "Six-digit code",
                        mandatory: false,
                        floatlabel: true,
                        classNameLabel: ["mb-2 block text-sm font-medium"],
                        classNameInput: ["w-full min-w-0"],
                      }}
                      value={authenticatorCode}
                      setValue={setAuthenticatorCode}
                    />
                  )}
                </div>
              )}
              <Button
                disabled={busy}
                size="sm"
                type={status.authenticator ? "secondary" : "primary"}
                onClick={() =>
                  update(
                    status.authenticator
                      ? "disableAuthenticator"
                      : setup
                        ? "enableAuthenticator"
                        : "setupAuthenticator",
                  )
                }
              >
                {app.t(
                  status.authenticator
                    ? "Disable authenticator"
                    : setup
                      ? "Confirm authenticator"
                      : "Set up authenticator",
                )}
              </Button>
            </section>
          )}
          {recoveryCodes && (
            <section className="space-y-4 rounded-xl border border-amber-800 bg-amber-950/20 p-5 sm:p-6">
              <h2 className="text-base font-semibold">{app.t("Recovery codes")}</h2>
              <p className="text-gray-400">
                {app.t("Save these recovery codes somewhere safe. Each code works once; they will not be shown again.")}
              </p>
              <pre className="overflow-x-auto rounded-lg bg-gray-950 p-4 font-mono text-sm leading-relaxed select-all">
                {recoveryCodes.join("\n")}
              </pre>
              <Button size="sm" onClick={() => setRecoveryCodes(undefined)}>
                {app.t("I have saved my recovery codes")}
              </Button>
            </section>
          )}
          {model.passkey && (
            <section className="space-y-4 rounded-xl border border-gray-700 bg-gray-900/40 p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-semibold">{app.t("Passkeys")}</h2>
                <Button size="sm" disabled={busy} onClick={() => update("passkeyOptions")}>
                  {app.t("Add passkey")}
                </Button>
              </div>
              {status.passkeys.map((passkey, index) => (
                <div
                  key={passkey.id}
                  className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-700 pt-4"
                >
                  <div className="min-w-0">
                    <p className="font-medium">
                      {app.t("Passkey")} {index + 1}
                    </p>
                    <p className="mt-1 break-all text-xs text-gray-400">{passkey.rpID}</p>
                  </div>
                  <Button
                    size="sm"
                    className="shrink-0"
                    disabled={busy}
                    type="danger"
                    onClick={() => update("removePasskey", passkey.id)}
                  >
                    {app.t("Remove")}
                  </Button>
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
};

export default PasswordSecurity;
