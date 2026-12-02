import React, { useState, useEffect, useRef } from "react";
import { Wrapper, Icon, ContentTypeRender } from "nystem-components";
import app from "nystem";

const TextareaLog = ({ view, model, path, value = "" }) => {
  const [log, setLog] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState(Boolean(view.value[model.errorField]));
  const rawLog = useRef();

  const makeLinks = (match, p1, p2, p3) => {
    let path = p3.split(/[/\\]/).join("/").split(":");
    path = `${path[0]}:${path[1]}`;

    return `(<a href="nystem://${view.baseView.value.host?.[0] || ""}${path}">${path}</a>)`;
  };

  const replace = (view.value.basepath || "").replace(/[/\\]/g, "[/\\\\]");

  const parseLog = (log) => {
    let parsedLog = log || "";

    if (replace) {
      parsedLog = parsedLog.replace(
        new RegExp(`(module\\.exports )?[( ](${replace})([^) ]+:[0-9]+(?::[0-9]+)?)[) ]`, "gim"),
        makeLinks,
      );
    }

    parsedLog = parsedLog
      // eslint-disable-next-line no-control-regex
      .replace(/\x1b\[((?:\d{1,3};?)+|)m/gim, (match, p1) => {
        const color = colors[parseInt(p1, 10)];
        return `</span><span${color ? ` style='color:${color};'` : ""}>`;
      });
    return `<pre>${parsedLog.replace(/\n/g, "</span><br/><span>")}</pre>`;
  };

  useEffect(() => {
    if (rawLog.current !== value) {
      rawLog.current = value;
      setLog(parseLog(value));
    }

    const updateLog = ({ data, error }) => {
      if (!data) return;
      if (error) setError(true);

      rawLog.current = `${rawLog.current || ""}${data}`;
      setLog((currentLog) => currentLog + parseLog(data));
    };

    app.connection.on(`server${app.capFirst(model.event || "log")}${view.id}`, updateLog);
    const clearLog = () => {
      setLog("");
      rawLog.current = "";
    };
    view.on("clearlog", clearLog);
    return () => {
      view.off("clearlog", clearLog);
      app.connection.off(`server${app.capFirst(model.event || "log")}${view.id}`, updateLog);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, view.id, view.value.basepath]);

  useEffect(() => {
    const projectPath = view.value.basepath || view.baseView?.getValue("path");
    if ((model.event || "log") !== "log" || !projectPath) return;
    let end = 0;
    const updateManagerLog = ({ detail }) => {
      if (typeof detail !== "string") return;
      let snapshot;
      try {
        snapshot = JSON.parse(detail);
      } catch {
        return;
      }
      if (
        !snapshot?.managerPaths?.includes(projectPath) ||
        typeof snapshot.log !== "string" ||
        !Number.isSafeInteger(snapshot.offset)
      )
        return;
      const nextEnd = snapshot.offset + snapshot.log.length;
      if (nextEnd === end) return;
      const fresh = snapshot.log.slice(nextEnd < end ? 0 : Math.max(0, end - snapshot.offset));
      end = nextEnd;
      rawLog.current = ((rawLog.current || "") + fresh).slice(-160000);
      setLog(parseLog(rawLog.current.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")));
    };
    const requestManagerLog = () =>
      window.dispatchEvent(new CustomEvent("nystemManagerLogRequest", { detail: projectPath }));
    window.addEventListener("nystemManagerLog", updateManagerLog);
    window.addEventListener("nystemManagerLogReady", requestManagerLog, { once: true });
    requestManagerLog();
    return () => {
      window.removeEventListener("nystemManagerLogReady", requestManagerLog);
      window.removeEventListener("nystemManagerLog", updateManagerLog);
      window.dispatchEvent(new CustomEvent("nystemManagerLogClose", { detail: projectPath }));
    };
  }, [model.event, view.value.basepath, view.baseView]);

  const className = model.className && model.className.join(" ");
  return (
    <div className={model.event ? "relative bg-black" : ""}>
      {model.event && (
        <div className="absolute right-2 top-1.5 z-10 flex gap-1 opacity-70 transition-opacity hover:opacity-100">
          {model.item && (!model.collapsedLines || expanded) && <ContentTypeRender path={path} items={model.item} />}
          <button
            type="button"
            className={`rounded bg-gray-800 px-2 py-1 text-xs text-gray-200 hover:bg-gray-700 ${model.collapsedLines && !expanded ? "invisible" : ""}`}
            onClick={() => {
              setLog("");
              setError(false);
              rawLog.current = "";
            }}
          >
            Clear
          </button>
          {model.collapsedLines && (
            <button
              type="button"
              aria-label={expanded ? "Collapse log" : "Expand log"}
              className={`rounded px-2 py-1 text-gray-200 ${error ? "bg-red-700 hover:bg-red-600" : "bg-gray-800 hover:bg-gray-700"}`}
              onClick={() => setExpanded(!expanded)}
            >
              <Icon icon={expanded ? "chevron-up" : "chevron-down"} className="h-3 w-3" />
            </button>
          )}
        </div>
      )}
      <code className="text-[12px] leading-[18px]">
        <Wrapper
          className={[model.wrapperClass, model.collapsedLines && !expanded && "overflow-x-hidden"]}
          onClick={(e) => {
            if (!e.target.href) return;
            e.stopPropagation();
            e.preventDefault();
            const path = e.target.href.split("/").slice(3);

            app.connection.emit({ type: "devtoolsnystvscode", server: view.id, path: path.join("/") });
          }}
        >
          <div
            className={[className, model.collapsedLines && !expanded && "mr-10 overflow-hidden"]
              .filter(Boolean)
              .join(" ")}
            dangerouslySetInnerHTML={{
              __html:
                model.collapsedLines && !expanded
                  ? parseLog((rawLog.current || "").split("\n").filter(Boolean).slice(-model.collapsedLines).join("\n"))
                  : log,
            }}
          />
        </Wrapper>
      </code>
    </div>
  );
};

export default TextareaLog;

const colors = {
  0: "",
  1: "white", // ch
  2: "#0A0",
  3: "#A50",
  4: "#00A",
  5: "#A0A",
  6: "#0AA",
  7: "#AAA",
  8: "#555",
  9: "#F55",
  10: "#5F5",
  11: "#FF5",
  12: "#55F",
  13: "#F5F",
  14: "#5FF",
  15: "#FFF",
  16: "#000000",
  17: "#00005f",
  18: "#000087",
  19: "#0000af",
  20: "#0000d7",
  21: "#0000ff",
  22: "#A0A0A0", // ch
  23: "#005f5f",
  24: "#005f87",
  25: "#005faf",
  26: "#005fd7",
  27: "#005fff",
  28: "#008700",
  29: "#00875f",
  30: "#008787",
  31: "red", // ch
  32: "green", // ch
  33: "yellow", // ch
  34: "#00af00",
  35: "#00af5f",
  36: "#00af87",
  37: "#00afaf",
  38: "#00afd7",
  39: "#00afff",
  40: "#00d700",
  41: "#00d75f",
  42: "#00d787",
  43: "#00d7af",
  44: "#00d7d7",
  45: "#00d7ff",
  46: "#00ff00",
  47: "#00ff5f",
  48: "#00ff87",
  49: "#00ffaf",
  50: "#00ffd7",
  51: "#00ffff",
  52: "#5f0000",
  53: "#5f005f",
  54: "#5f0087",
  55: "#5f00af",
  56: "#5f00d7",
  57: "#5f00ff",
  58: "#5f5f00",
  59: "#5f5f5f",
  60: "#5f5f87",
  61: "#5f5faf",
  62: "#5f5fd7",
  63: "#5f5fff",
  64: "#5f8700",
  65: "#5f875f",
  66: "#5f8787",
  67: "#5f87af",
  68: "#5f87d7",
  69: "#5f87ff",
  70: "#5faf00",
  71: "#5faf5f",
  72: "#5faf87",
  73: "#5fafaf",
  74: "#5fafd7",
  75: "#5fafff",
  76: "#5fd700",
  77: "#5fd75f",
  78: "#5fd787",
  79: "#5fd7af",
  80: "#5fd7d7",
  81: "#5fd7ff",
  82: "#5fff00",
  83: "#5fff5f",
  84: "#5fff87",
  85: "#5fffaf",
  86: "#5fffd7",
  87: "#5fffff",
  88: "#870000",
  89: "#87005f",
  90: "#870087",
  91: "#8700af",
  92: "#8700d7",
  93: "#8700ff",
  94: "#875f00",
  95: "#875f5f",
  96: "#875f87",
  97: "#875faf",
  98: "#875fd7",
  99: "#875fff",
  100: "#878700",
  101: "#87875f",
  102: "#878787",
  103: "#8787af",
  104: "#8787d7",
  105: "#8787ff",
  106: "#87af00",
  107: "#87af5f",
  108: "#87af87",
  109: "#87afaf",
  110: "#87afd7",
  111: "#87afff",
  112: "#87d700",
  113: "#87d75f",
  114: "#87d787",
  115: "#87d7af",
  116: "#87d7d7",
  117: "#87d7ff",
  118: "#87ff00",
  119: "#87ff5f",
  120: "#87ff87",
  121: "#87ffaf",
  122: "#87ffd7",
  123: "#87ffff",
  124: "#af0000",
  125: "#af005f",
  126: "#af0087",
  127: "#af00af",
  128: "#af00d7",
  129: "#af00ff",
  130: "#af5f00",
  131: "#af5f5f",
  132: "#af5f87",
  133: "#af5faf",
  134: "#af5fd7",
  135: "#af5fff",
  136: "#af8700",
  137: "#af875f",
  138: "#af8787",
  139: "#af87af",
  140: "#af87d7",
  141: "#af87ff",
  142: "#afaf00",
  143: "#afaf5f",
  144: "#afaf87",
  145: "#afafaf",
  146: "#afafd7",
  147: "#afafff",
  148: "#afd700",
  149: "#afd75f",
  150: "#afd787",
  151: "#afd7af",
  152: "#afd7d7",
  153: "#afd7ff",
  154: "#afff00",
  155: "#afff5f",
  156: "#afff87",
  157: "#afffaf",
  158: "#afffd7",
  159: "#afffff",
  160: "#d70000",
  161: "#d7005f",
  162: "#d70087",
  163: "#d700af",
  164: "#d700d7",
  165: "#d700ff",
  166: "#d75f00",
  167: "#d75f5f",
  168: "#d75f87",
  169: "#d75faf",
  170: "#d75fd7",
  171: "#d75fff",
  172: "#d78700",
  173: "#d7875f",
  174: "#d78787",
  175: "#d787af",
  176: "#d787d7",
  177: "#d787ff",
  178: "#d7af00",
  179: "#d7af5f",
  180: "#d7af87",
  181: "#d7afaf",
  182: "#d7afd7",
  183: "#d7afff",
  184: "#d7d700",
  185: "#d7d75f",
  186: "#d7d787",
  187: "#d7d7af",
  188: "#d7d7d7",
  189: "#d7d7ff",
  190: "#d7ff00",
  191: "#d7ff5f",
  192: "#d7ff87",
  193: "#d7ffaf",
  194: "#d7ffd7",
  195: "#d7ffff",
  196: "#ff0000",
  197: "#ff005f",
  198: "#ff0087",
  199: "#ff00af",
  200: "#ff00d7",
  201: "#ff00ff",
  202: "#ff5f00",
  203: "#ff5f5f",
  204: "#ff5f87",
  205: "#ff5faf",
  206: "#ff5fd7",
  207: "#ff5fff",
  208: "#ff8700",
  209: "#ff875f",
  210: "#ff8787",
  211: "#ff87af",
  212: "#ff87d7",
  213: "#ff87ff",
  214: "#ffaf00",
  215: "#ffaf5f",
  216: "#ffaf87",
  217: "#ffafaf",
  218: "#ffafd7",
  219: "#ffafff",
  220: "#ffd700",
  221: "#ffd75f",
  222: "#ffd787",
  223: "#ffd7af",
  224: "#ffd7d7",
  225: "#ffd7ff",
  226: "#ffff00",
  227: "#ffff5f",
  228: "#ffff87",
  229: "#ffffaf",
  230: "#ffffd7",
  231: "#ffffff",
  232: "#080808",
  233: "#121212",
  234: "#1c1c1c",
  235: "#262626",
  236: "#303030",
  237: "#3a3a3a",
  238: "#444444",
  239: "#4e4e4e",
  240: "#585858",
  241: "#626262",
  242: "#6c6c6c",
  243: "#767676",
  244: "#808080",
  245: "#8a8a8a",
  246: "#949494",
  247: "#9e9e9e",
  248: "#a8a8a8",
  249: "#b2b2b2",
  250: "#bcbcbc",
  251: "#c6c6c6",
  252: "#d0d0d0",
  253: "#dadada",
  254: "#e4e4e4",
  255: "#eeeeee",
};
