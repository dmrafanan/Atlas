"use client";
import { useState } from "react";
import { Waves, Menu, X } from "lucide-react";
import type { StaffMember } from "./client";
import { SignOutButton } from "./SignOutButton";
import { staffLinks } from "./navigation";
import "../inbox/inbox.css";
import "./workspace.css";

export function StaffMenu({ member }: { member: StaffMember }) {
  const [open, setOpen] = useState(false);
  const path = window.location.pathname.replace(/\/$/, "");
  return <aside className="hi-sidebar staff-menu">
    <a className="hb-brand" href="/inbox"><Waves/><span>harbor.</span></a>
    <button type="button" aria-expanded={open} aria-controls="staff-links"
      onClick={() => setOpen(!open)}>
      {open ? <X size={18}/> : <Menu size={18}/>} Menu
    </button>
    <nav id="staff-links" aria-label="Staff workspace" data-open={open}>
      <strong>{member.role === "admin" ? "Administrator" : "Employee"}</strong>
      {staffLinks(member).map(({href, label}) =>
        <a key={href} href={href} aria-current={path === href ? "page" : undefined}>{label}</a>
      )}
      <span className="hi-staff-account">{member.email}</span>
      {!member.user_id.startsWith("local:") && <SignOutButton/>}
    </nav>
  </aside>;
}
