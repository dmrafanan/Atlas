"use client";
import { useEffect, useState, type ReactNode } from "react";
import { staffRequest, type StaffMember, type StaffStatus } from "./client";
import { StaffMenu } from "./StaffMenu";
import { StaffAccess } from "./StaffAccess";
export function StaffGate({ children }: { children: (member: StaffMember) => ReactNode }) {
  const [status, setStatus] = useState<StaffStatus | null>(null), [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const check = async () => {
      try { const next = await staffRequest<StaffStatus>(); if (active) { setStatus(next); setError(""); } }
      catch { if (active) { setStatus(null); setError("Agent access could not be checked. Please refresh to try again."); } }
    };
    void check(); const timer = setInterval(check, 10000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  if (error) return <div className="hb-store hs-access"><div className="hs-error" role="alert">{error}<a href="/staff">Agent sign-in</a></div></div>;
  if (!status) return <div className="hb-store hs-access" role="status">Checking agent access…</div>;
  if (!status.member) return <StaffAccess />;
  return <div className="hb-store hi-app"><StaffMenu member={status.member}/>{children(status.member)}</div>;
}
