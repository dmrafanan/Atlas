import { StaffError } from "../staff/access";
import { publicPolicies, type Source } from "./catalog";

export function replyEvidence(policyId: unknown): Source[] {
  if (policyId === undefined) return [];
  const policy = publicPolicies.find(item => item.id === policyId);
  if (!policy) throw new StaffError("Select a published Harbor policy.");
  return [{id: policy.id, title: policy.title, quote: policy.text}];
}
