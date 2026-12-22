import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import type { AppState } from "../../shared";
import { attach } from "../feed";
const { resize, input } = window.loop;
// The terminal keeps its own dark ground in both color schemes, as Claude
// Code's colors expect.
const theme = {
  background: "#14201b",
  foreground: "#e4eee8",
  cursor: "#7fd6b1",
  cursorAccent: "#14201b",
  selectionBackground: "#3d6454",
  black: "#22322b",
  red: "#f0806b",
  green: "#79c98f",
  yellow: "#e0b566",
  blue: "#7fb2e5",
  magenta: "#cf9be0",
  cyan: "#71c9c4",
  white: "#dbe6e0",
  brightBlack: "#7d9288",
  brightRed: "#ff9c89",
  brightGreen: "#98e0ab",
  brightYellow: "#f4cd85",
  brightBlue: "#a1c9f2",
  brightMagenta: "#e2b8ef",
  brightCyan: "#93dfda",
  brightWhite: "#ffffff",
};
// A terminal on the lane's running session, for as long as it is mounted.
export function useTerminal(s: AppState) {
  const box = useRef<HTMLDivElement>(null),
    term = useRef<Terminal>(null);
  useEffect(() => {
    const t = new Terminal({
      fontFamily: "Menlo, 'Hangul Cells', monospace",
      fontSize: 13,
      lineHeight: 1.15,
      theme,
      cursorBlink: true,
      scrollback: 5000,
    });
    const fitter = new FitAddon();
    t.loadAddon(fitter);
    t.open(box.current!);
    term.current = t;
    // While old output is replayed, its queries must not be answered again.
    let restoring = !!s.replay;
    t.onData((value) => {
      if (!restoring && !s.preview) input(value, s.scope);
    });
    t.onResize(({ cols, rows }) => resize(cols, rows, s.scope));
    fitter.fit();
    resize(t.cols, t.rows, s.scope);
    const observer = new ResizeObserver(() => {
      if (box.current?.offsetWidth) fitter.fit();
    });
    observer.observe(box.current!);
    if (s.replay)
      t.write(s.replay, () => {
        restoring = false;
      });
    const detach = attach(s.epoch, (text) => t.write(text));
    t.focus();
    return () => {
      detach();
      observer.disconnect();
      t.dispose();
    };
  }, []);
  return { box, focus: () => term.current?.focus() };
}
