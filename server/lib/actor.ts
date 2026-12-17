export type Role = "owner" | "approver" | "editor" | "viewer";

export type Actor =
  | { type: "user"; id: string; label: string; role: Role; clinicalReviewer: boolean }
  | { type: "agent"; id: string; label: string }
  | { type: "system"; id: "system"; label: string };

export const systemActor = (label = "scheduler"): Actor => ({ type: "system", id: "system", label });

export function actorRef(a: Actor): string {
  return `${a.type}:${a.id}`;
}

const rank: Record<Role, number> = { viewer: 0, editor: 1, approver: 2, owner: 3 };

/** Capabilities. Agents and the system can never approve or publish on their own. */
export type Capability =
  | "read"
  | "edit_content"
  | "approve"
  | "publish"
  | "clinical_review"
  | "manage_settings"
  | "manage_users"
  | "run_agents";

export function can(a: Actor, cap: Capability): boolean {
  if (a.type === "agent") return ["read", "edit_content", "run_agents"].includes(cap);
  if (a.type === "system") return ["read", "edit_content", "run_agents"].includes(cap);
  switch (cap) {
    case "read":
      return true;
    case "edit_content":
    case "run_agents":
      return rank[a.role] >= rank.editor;
    case "approve":
    case "publish":
      return rank[a.role] >= rank.approver;
    case "clinical_review":
      return a.clinicalReviewer;
    case "manage_settings":
    case "manage_users":
      return a.role === "owner";
  }
}
