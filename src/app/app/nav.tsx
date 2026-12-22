"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2, Factory, FileText, LayoutDashboard, MessageCircle, Mic, Settings, ShoppingCart, TriangleAlert, Users, type LucideIcon } from "lucide-react";

type Item = { href: string; label: string; icon: LucideIcon };

const GROUPS: { heading: string; items: Item[] }[] = [
  {
    heading: "Work",
    items: [
      { href: "/app", label: "Dashboard", icon: LayoutDashboard },
      { href: "/app/orders", label: "Orders", icon: FileText },
      { href: "/app/purchase-orders", label: "Mill POs", icon: ShoppingCart },
      { href: "/app/voice", label: "Voice order", icon: Mic },
    ],
  },
  {
    heading: "Production",
    items: [
      { href: "/app/floor", label: "Shop floor", icon: Factory },
      { href: "/app/risk", label: "Risk review", icon: TriangleAlert },
    ],
  },
  { heading: "Messages", items: [{ href: "/app/inbox", label: "WhatsApp inbox", icon: MessageCircle }] },
  {
    heading: "Contacts",
    items: [
      { href: "/app/buyers", label: "Buyers", icon: Users },
      { href: "/app/mills", label: "Mills", icon: Building2 },
    ],
  },
];

const SETTINGS: Item = { href: "/app/settings", label: "Settings", icon: Settings };

function NavItem({ item, path }: { item: Item; path: string }) {
  const active = item.href === "/app" ? path === "/app" : path.startsWith(item.href);
  const Icon = item.icon;
  return (
    <Link href={item.href} aria-current={active ? "page" : undefined} className="nav-link">
      <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} aria-hidden="true" />
      {item.label}
    </Link>
  );
}

/** Grouped links on wide screens; one scrolling row on phones (headings hidden, Settings included). */
export function NavLinks() {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:block lg:overflow-visible lg:pb-0">
      {GROUPS.map((g) => (
        <div key={g.heading} className="contents lg:block">
          <p className="nav-heading hidden lg:block">{g.heading}</p>
          <div className="contents lg:block lg:space-y-0.5">
            {g.items.map((i) => (
              <NavItem key={i.href} item={i} path={path} />
            ))}
          </div>
        </div>
      ))}
      <div className="contents lg:hidden">
        <NavItem item={SETTINGS} path={path} />
      </div>
    </nav>
  );
}

export function SettingsLink() {
  const path = usePathname();
  return <NavItem item={SETTINGS} path={path} />;
}
