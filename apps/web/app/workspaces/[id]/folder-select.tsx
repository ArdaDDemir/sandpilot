import type { WorkspaceWorktreesResponse } from "@sandpilot/shared";

type FolderSelectProps = {
  folder: string | null;
  folders: WorkspaceWorktreesResponse | null;
  onChange: (folder: string | null) => void;
};

/** Chooses between the project folder and the folders of agents, once there are any. */
export function FolderSelect({ folder, folders, onChange }: FolderSelectProps) {
  if (!folders?.worktrees.length) {
    return null;
  }

  return (
    <label className="folder-select">
      Folder
      <select onChange={(event) => onChange(event.target.value || null)} value={folder ?? ""}>
        <option value="">
          Project folder{folders.current ? ` (${folders.current})` : ""}
        </option>
        {folders.worktrees.map(({ branch, name }) => (
          <option key={name} value={name}>
            {branch ?? name}
          </option>
        ))}
      </select>
    </label>
  );
}
