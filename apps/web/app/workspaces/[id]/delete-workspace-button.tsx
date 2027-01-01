"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiUrl, errorMessageFrom } from "../../api";

type DeleteWorkspaceButtonProps = {
  workspaceId: string;
  workspaceName: string;
};

export function DeleteWorkspaceButton({
  workspaceId,
  workspaceName
}: DeleteWorkspaceButtonProps) {
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const deleteWorkspace = async () => {
    const confirmed = window.confirm(
      `Delete "${workspaceName}"? This removes the workspace container, Docker volume, and files. This cannot be undone.`
    );

    if (!confirmed) {
      return;
    }

    setDeleting(true);
    setError(null);

    try {
      const response = await fetch(`${apiUrl}/workspaces/${workspaceId}`, {
        credentials: "include",
        method: "DELETE"
      });

      if (!response.ok) {
        setError(errorMessageFrom(await response.json(), "Failed to delete workspace"));
        return;
      }

      router.push("/workspaces");
      router.refresh();
    } catch {
      setError("Failed to delete workspace");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="danger-action">
      <button
        className="danger-button"
        disabled={deleting}
        onClick={() => void deleteWorkspace()}
        type="button"
      >
        {deleting ? "Deleting..." : "Delete workspace"}
      </button>
      {error ? <p className="form-error">{error}</p> : null}
    </div>
  );
}
