import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./Icon";
export type Tab = "" | "memory" | "lab";
// A modal panel at the side. The native dialog keeps focus inside, closes
// on Esc and returns focus to where it was.
export function Drawer({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => box.current!.showModal(), []);
  return (
    <dialog
      ref={box}
      className="drawer"
      aria-label={title}
      onClose={close}
      onClick={(e) => {
        if (e.target === box.current) close();
      }}
    >
      <div className="sheet">
        <header>
          <h2>{title}</h2>
          <button
            className="bare"
            aria-label="닫기"
            title="닫기 Esc"
            onClick={close}
          >
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
