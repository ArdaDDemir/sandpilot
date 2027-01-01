"use client";

import { useState } from "react";
import type { WorkspaceWorktreeRemoveResponse } from "@sandpilot/shared";
import { callApi } from "../../api";
import { Modal } from "../../modal";

type RemoveFolderProps = {
  branch: string | null;
  folder: string;
  onRemoved: () => void;
  workspaceId: string;
};

/** Removes the folder of an agent. The branch and the conversation stay. */
export function RemoveFolder({ branch, folder, onRemoved, workspaceId }: RemoveFolderProps) {
  const [error, setError] = useState<string | null>(null);
  const [hasChanges, setHasChanges] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [pending, setPending] = useState(false);

  const close = () => {
    setError(null);
    setHasChanges(false);
    setIsOpen(false);
  };

  const remove = async () => {
    setError(null);
    setPending(true);
    const result = await callApi<WorkspaceWorktreeRemoveResponse>(
      `/workspaces/${workspaceId}/git/worktrees/${folder}${hasChanges ? "?force=true" : ""}`,
      "The folder could not be removed",
      { method: "DELETE" }
    );
    setPending(false);

    if (result.ok) {
      close();
      onRemoved();
    } else if (result.code === "WORKTREE_HAS_CHANGES") {
      setHasChanges(true);
    } else {
      setError(result.message);
    }
  };

  return (
    <>
      <button className="secondary-button" onClick={() => setIsOpen(true)} type="button">
        Remove folder
      </button>
      {isOpen ? (
        <Modal onClose={close} title={hasChanges ? "Delete the changes too?" : "Remove the folder?"}>
          {hasChanges ? (
            <p>
              The folder of {branch ?? folder} has changes that are not committed. Removing the
              folder deletes them for good.
            </p>
          ) : (
            <p>
              This deletes the folder of {branch ?? folder}, with files that Git ignores, such as
              installed packages. The branch with its commits and the conversation stay, and
              resuming the session brings the folder back.
            </p>
          )}
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="provider-actions">
            <button
              className={hasChanges ? "danger-button" : undefined}
              disabled={pending}
              onClick={() => void remove()}
              type="button"
            >
              {hasChanges ? "Delete changes and folder" : "Remove folder"}
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
