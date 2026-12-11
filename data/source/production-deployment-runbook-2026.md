---
document_id: production-deployment-runbook-2026
title: Production Deployment Runbook
version: 2026.3
effective_date: 2026-04-01
status: active
allowed_groups: engineering,sre
---
# Standard Deployment Process

## Change window

Standard production deployments occur Tuesday through Thursday between 09:00
and 15:00 UTC. A service owner may define a narrower window when customer
traffic or downstream dependencies require it.

## Required preparation

Every deployment requires a peer-approved change, passing automated checks, a
written rollback procedure, and a named deployment owner. The owner must confirm
that dashboards and alerts are available before starting.

## Validation

After deployment, the owner monitors service errors, latency, and key business
metrics for at least 15 minutes before closing the change.

<!-- PAGE BREAK -->

# Rollback and Incident Escalation

## Automatic rollback threshold

The deployment owner must begin rollback when the service error rate exceeds two
percent for five consecutive minutes and the increase is attributable to the
change. A lower threshold may be documented for critical services.

## Severity-one escalation

For a suspected severity-one incident, page the incident commander and primary
service on-call within five minutes. Customer impact takes priority over
completing the deployment.

## Communication

Post incident updates in the incident channel at least every 30 minutes while
customer impact continues.

<!-- PAGE BREAK -->

# Emergency Changes and Follow-up

## Emergency deployment

An emergency production deployment requires approval from both the incident
commander and the affected service's on-call engineer. The change may occur
outside the standard window, but it still requires a documented rollback
procedure.

## Post-incident review

A written post-incident review must be completed within two business days after
a severity-one incident is resolved. It must identify customer impact, timeline,
contributing factors, corrective actions, and action owners.

## Access

This runbook is restricted to Engineering and Site Reliability Engineering.
Employees outside those groups must not receive its text through search results
or generated answers.

