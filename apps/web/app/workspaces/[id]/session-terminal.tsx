"use client";

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { FitAddon } from "@xterm/addon-fit";
import type { Terminal } from "@xterm/xterm";
import { limitTerminalRepeats } from "@sandpilot/shared";
import { terminalOptions } from "../../terminal-theme";

export type TerminalSize = { cols: number; rows: number };
export type SessionTerminalHandle = { write: (data: string) => void };

/** Agents draw for this size while nobody looks, so that their questions fit. */
const hiddenSize: TerminalSize = { cols: 120, rows: 60 };
const smallestSide = 120;

type SessionTerminalProps = {
  /** False for the output of a session that ended. */
  isRunning: boolean;
  isVisible: boolean;
  onInput: (data: string) => void;
  onSize: (size: TerminalSize) => void;
  ref: Ref<SessionTerminalHandle>;
};

export function SessionTerminal({
  isRunning,
  isVisible,
  onInput,
  onSize,
  ref
}: SessionTerminalProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const latest = useRef({ isRunning, onInput, onSize });
  // Output can arrive before the terminal is loaded.
  const early = useRef<string[]>([]);
  const [loaded, setLoaded] = useState<{ fit: FitAddon; terminal: Terminal } | null>(null);

  useEffect(() => {
    latest.current = { isRunning, onInput, onSize };
  });

  useImperativeHandle(
    ref,
    () => ({
      write: (data) => {
        if (loaded) {
          loaded.terminal.write(data);
        } else {
          early.current.push(data);
        }
      }
    }),
    [loaded]
  );

  useEffect(() => {
    let isCurrent = true;
    let terminal: Terminal | undefined;

    void Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]).then(
      ([xterm, addon]) => {
        if (!isCurrent) {
          return;
        }

        const fit = new addon.FitAddon();
        terminal = new xterm.Terminal({ ...terminalOptions, ...hiddenSize });
        limitTerminalRepeats(terminal);
        terminal.loadAddon(fit);
        terminal.onData((data) => latest.current.onInput(data));
        // Nothing reads the keys of an ended session, so Tab leads to what comes next.
        terminal.attachCustomKeyEventHandler(
          ({ key }) => latest.current.isRunning || key !== "Tab"
        );
        early.current.splice(0).forEach((data) => terminal?.write(data));
        setLoaded({ fit, terminal });
      }
    );

    return () => {
      isCurrent = false;
      terminal?.dispose();
      setLoaded(null);
    };
  }, []);

  useEffect(() => {
    const container = containerRef.current;

    if (!loaded || !container) {
      return;
    }

    const { fit, terminal } = loaded;

    if (!isVisible) {
      terminal.resize(hiddenSize.cols, hiddenSize.rows);
      latest.current.onSize(hiddenSize);
      return;
    }

    if (!terminal.element) {
      terminal.open(container);
    }

    const fitTerminal = () => {
      const { height, width } = container.getBoundingClientRect();

      if (height >= smallestSide && width >= smallestSide) {
        fit.fit();
        latest.current.onSize({ cols: terminal.cols, rows: terminal.rows });
      }
    };
    const observer = new ResizeObserver(fitTerminal);
    observer.observe(container);

    // On a phone, this would open the keyboard.
    if (latest.current.isRunning && window.matchMedia("(pointer: fine)").matches) {
      terminal.focus();
    }

    return () => observer.disconnect();
  }, [isVisible, loaded]);

  return <div className="terminal-surface" hidden={!isVisible} ref={containerRef} />;
}
