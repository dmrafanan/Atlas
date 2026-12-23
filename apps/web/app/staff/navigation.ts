import type { StaffMember } from "./client";

export function staffLinks(member: Pick<StaffMember, "role" | "user_id">) {
  const demo = member.user_id.startsWith("demo:");
  const links = [
    { href: "/inbox", label: "Live inbox" },
    { href: "/support", label: "Orders & cases" },
  ];
  if (demo) links.push({ href: "/employee", label: "Employee portal" });
  links.push({ href: "/knowledge", label: "Knowledge assistant" });
  if (member.role === "admin") {
    links.push(
      { href: "/staff/analytics", label: "Analytics" },
      { href: "/staff/team", label: "Manage team" },
    );
    if (demo) links.push({ href: "/staff/hr", label: "Leave reviews" });
  }
  links.push(
    { href: "/evals", label: "AI evaluations" },
    { href: "/portfolio", label: "Project evidence" },
    { href: "/staff", label: "My account" },
    { href: "/", label: "Customer view" },
  );
  if (member.user_id.startsWith("local:")) links.push({ href: "/support/lab", label: "Local benchmark lab" });
  return links;
}
