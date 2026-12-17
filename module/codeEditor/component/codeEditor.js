import { useEffect, useEffectEvent, useRef, useState } from "react";
import { shikiToMonaco } from "@shikijs/monaco";
import * as monaco from "monaco-editor/editor/editor.api";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import "monaco-editor/features/register.all";
import "monaco-editor/languages/definitions/register.all";
import { bundledLanguagesInfo, createHighlighter } from "shiki";
import theme from "../client/theme.json";

window.MonacoEnvironment = { getWorker: () => new EditorWorker() };

monaco.editor.setTheme("vs-dark");

let highlighterPromise;

const loadLanguage = async (path) => {
  highlighterPromise ??= createHighlighter({ themes: [theme], langs: [] }).then((highlighter) => {
    shikiToMonaco(highlighter, monaco);
    return highlighter;
  });
  const highlighter = await highlighterPromise;

  const filename = path.split("/").pop().toLowerCase();
  const extension = filename.split(".").pop();
  const findLanguage = (name) =>
    bundledLanguagesInfo.find(({ id, aliases = [] }) => [id, ...aliases].includes(name))?.id;
  const registered = monaco.languages.getLanguages();
  const language =
    findLanguage({ eslintrc: "jsonc", prettierrc: "jsonc", plist: "xml" }[extension] || extension) ||
    findLanguage(
      registered.find(
        ({ extensions = [], filenames = [] }) =>
          extensions.includes(`.${extension}`) || filenames.some((name) => name.toLowerCase() === filename),
      )?.id,
    );
  if (!language) return "plaintext";

  if (!registered.some(({ id }) => id === language)) {
    monaco.languages.register({ id: language });
    monaco.languages.setLanguageConfiguration(language, {
      brackets: [
        ["{", "}"],
        ["[", "]"],
        ["(", ")"],
      ],
    });
  }
  if (!highlighter.getLoadedLanguages().includes(language)) {
    await highlighter.loadLanguage(language);
    shikiToMonaco(highlighter, monaco);
  }
  return language;
};

const CodeEditor = ({ value, path, onChange, onSave, readOnly, autoFocus, ariaLabel, className = "h-full" }) => {
  const element = useRef();
  const [editor, setEditor] = useState();
  const text = value.replace(/\r\n?/g, "\n");

  const change = useEffectEvent((value) => onChange?.(value));
  const save = useEffectEvent(() => onSave?.());
  const createEditor = useEffectEvent((language) => {
    const editor = monaco.editor.create(element.current, {
      value: text,
      language,
      readOnly,
      ariaLabel,
      automaticLayout: true,
      fontSize: 12,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      tabSize: 2,
      unusualLineTerminators: "off",
      wordBasedSuggestions: "off",
    });
    editor.onDidChangeModelContent(({ isFlush }) => {
      if (!isFlush) change(editor.getValue({ lineEnding: "\n" }));
    });
    editor.onKeyDown((event) => {
      if (!(event.ctrlKey || event.metaKey) || event.code !== "KeyS") return;
      event.preventDefault();
      save();
    });
    if (autoFocus) editor.focus();
    setEditor(editor);
    return editor;
  });

  useEffect(() => {
    let active = true;
    let editor;
    loadLanguage(path)
      .catch((error) => {
        console.error("codeEditor: could not load highlighting", error);
        return "plaintext";
      })
      .then((language) => {
        if (active) editor = createEditor(language);
      });
    return () => {
      active = false;
      editor?.dispose();
      setEditor(undefined);
    };
  }, [path]);

  useEffect(() => {
    if (editor && editor.getValue({ lineEnding: "\n" }) !== text) editor.setValue(text);
  }, [editor, text]);

  useEffect(() => {
    editor?.updateOptions({ readOnly });
  }, [editor, readOnly]);

  return <div ref={element} className={className} />;
};

export default CodeEditor;
