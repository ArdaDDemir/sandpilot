"use client";

import { useEffect, useRef } from "react";

type ModalProps = {
  children: React.ReactNode;
  onClose: () => void;
  title: string;
};

/** Native dialog: focus trapping, Escape and the backdrop come from the browser. */
export function Modal({ children, onClose, title }: ModalProps) {
  const ref = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = ref.current;

    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }, []);

  return (
    <dialog aria-label={title} className="modal" onClose={onClose} ref={ref}>
      <div className="modal-header">
        <h2>{title}</h2>
        <button
          className="secondary-button"
          onClick={() => ref.current?.close()}
          type="button"
        >
          Close
        </button>
      </div>
      {children}
    </dialog>
  );
}
