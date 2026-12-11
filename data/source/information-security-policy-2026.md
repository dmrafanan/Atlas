---
document_id: information-security-policy-2026
title: Information Security Policy
version: 2026.1
effective_date: 2026-02-01
status: active
allowed_groups: employees,hr,engineering,sre,finance
---
# Information Classification

## Classification levels

Northstar uses four information classifications: Public, Internal, Confidential,
and Restricted. Public information is approved for external release. Internal
information is limited to Northstar workers. Confidential information requires a
business need to know. Restricted information includes production credentials,
private encryption keys, and regulated personal data.

## Handling requirements

Confidential and Restricted information must be encrypted in transit and at rest.
Restricted information may be stored only in approved systems and may not be
copied into personal notes, consumer file-sharing services, or public AI tools.

<!-- PAGE BREAK -->

# Security Incident Response

## Reporting

Suspected security incidents must be reported to the Security Operations channel
within 15 minutes of discovery. Employees should report incomplete information
immediately rather than delay while investigating.

## Compromised credentials

Confirmed compromised production credentials must be revoked or rotated within
four hours. The on-call security engineer coordinates credential rotation with
the affected service owner.

## Evidence retention

Relevant security logs must be preserved for at least 90 days after an incident
is opened. Employees must not delete, modify, or privately copy potential
evidence.

<!-- PAGE BREAK -->

# Identity and Device Security

## Multi-factor authentication

Multi-factor authentication is required for email, source control, production
systems, and administrative consoles. Hardware-backed authentication is required
for production administrators.

## Passwords

Passwords must contain at least 14 characters. Password reuse across Northstar
and personal services is prohibited. Passwords must not be shared through chat,
email, tickets, or source code.

## Device updates

Company-managed devices must install critical security updates within seven
calendar days of release. Security may require a shorter deadline for an actively
exploited vulnerability.

