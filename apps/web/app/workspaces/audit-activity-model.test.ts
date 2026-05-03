import assert from "node:assert/strict";
import test from "node:test";
import type { AuditEventCard } from "@sandpilot/shared";
import { buildAuditEventView } from "./[id]/audit-activity-model";

const auditEvent = (
  overrides: Partial<AuditEventCard> = {}
): AuditEventCard => ({
  action: "workspace.git_committed",
  createdAt: "2026-05-03T10:00:00.000Z",
  id: "audit_1",
  metadata: {
    content: "do not render",
    messageLength: 7,
    token: "github_pat_secret"
  },
  subjectId: "workspace_1",
  subjectType: "workspace",
  userId: "user_1",
  workspaceId: "workspace_1",
  ...overrides
});

test("audit activity view maps known actions and only exposes safe metadata", () => {
  const view = buildAuditEventView(auditEvent());

  assert.equal(view.title, "Git commit created");
  assert.equal(view.subject, "workspace: workspace_1");
  assert.deepEqual(view.metadataEntries, [
    {
      label: "Message length",
      value: "7"
    }
  ]);
});

test("audit activity view humanizes unknown actions", () => {
  const view = buildAuditEventView(
    auditEvent({
      action: "workspace.custom_event",
      metadata: {
        branch: "main"
      },
      subjectId: null,
      subjectType: "workspace"
    })
  );

  assert.equal(view.title, "Workspace custom event");
  assert.equal(view.subject, "workspace");
  assert.deepEqual(view.metadataEntries, [
    {
      label: "Branch",
      value: "main"
    }
  ]);
});
