import { Check, KeyRound, Package, PenLine, Send, Settings, Sparkles, Trash2, Users, type LucideIcon } from "lucide-react";

type Described = { text: string; icon: LucideIcon; tone: string };

/** Plain wording and an icon for each kind of audit event. */
const ACTIVITY: Record<string, Described> = {
  "so.drafted": { text: "drafted a sale order", icon: Sparkles, tone: "bg-brand-mist text-link" },
  "so.approved": { text: "approved sale order", icon: Check, tone: "bg-ok-bg text-ok" },
  "so.deleted": { text: "deleted sale order", icon: Trash2, tone: "bg-danger-bg text-danger" },
  "po.drafted": { text: "drafted a mill PO", icon: Sparkles, tone: "bg-brand-mist text-link" },
  "po.approved": { text: "approved mill PO", icon: Check, tone: "bg-ok-bg text-ok" },
  "po.sent": { text: "sent mill PO", icon: Send, tone: "bg-info-bg text-info" },
  "po.deleted": { text: "deleted mill PO", icon: Trash2, tone: "bg-danger-bg text-danger" },
  "lot.created": { text: "started lot", icon: Package, tone: "bg-raised text-muted" },
  "lot.update": { text: "updated lot", icon: Package, tone: "bg-raised text-muted" },
  "lot.dispatched": { text: "dispatched lot", icon: Send, tone: "bg-ok-bg text-ok" },
  "buyer.deleted": { text: "deleted buyer", icon: Trash2, tone: "bg-danger-bg text-danger" },
  "mill.deleted": { text: "deleted mill", icon: Trash2, tone: "bg-danger-bg text-danger" },
  "team.added": { text: "added team member", icon: Users, tone: "bg-raised text-muted" },
  "team.removed": { text: "removed team member", icon: Users, tone: "bg-raised text-muted" },
  "team.password_reset": { text: "reset the password of", icon: KeyRound, tone: "bg-raised text-muted" },
  "factory.created": { text: "set up the workspace", icon: Settings, tone: "bg-raised text-muted" },
  "factory.updated": { text: "changed business settings", icon: Settings, tone: "bg-raised text-muted" },
  "profile.updated": { text: "updated their profile", icon: PenLine, tone: "bg-raised text-muted" },
  "auth.login": { text: "signed in", icon: KeyRound, tone: "bg-raised text-muted" },
  "auth.logout": { text: "signed out", icon: KeyRound, tone: "bg-raised text-muted" },
  "auth.password_change": { text: "changed their password", icon: KeyRound, tone: "bg-raised text-muted" },
  "auth.session_revoked": { text: "signed out another device", icon: KeyRound, tone: "bg-raised text-muted" },
};

export function describeEvent(action: string): Described {
  return ACTIVITY[action] ?? { text: action.replace(/[._]/g, " "), icon: PenLine, tone: "bg-raised text-muted" };
}
