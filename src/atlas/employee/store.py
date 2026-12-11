"""Durable self-service HR records; PostgreSQL row locks / SQLite write locks.

The private schema has no browser Data API access. Only trusted operators provision
employees and entitlements. Pending requests reserve days until HR resolves them.
"""

from __future__ import annotations

import hashlib
import json
import time
from contextlib import contextmanager
from datetime import datetime, timedelta
from functools import lru_cache
from uuid import NAMESPACE_URL, uuid4, uuid5
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import (
    Boolean,
    Column,
    Float,
    Index,
    Integer,
    MetaData,
    String,
    Table,
    Text,
    create_engine,
    func,
    select,
    text,
)

from atlas.config import get_settings
from atlas.employee.models import LeaveDetails


def business_today():
    return datetime.now(ZoneInfo(get_settings().employee_timezone)).date()


def weekdays(details):
    return sum(
        (details.start_date + timedelta(days=i)).weekday() < 5
        for i in range((details.end_date - details.start_date).days + 1)
    )


class EmployeeStore:
    def __init__(self, url):
        options = (
            {"connect_timeout": 10, "options": "-c statement_timeout=10000 -c lock_timeout=5000"}
            if url.startswith("postgresql")
            else {"timeout": 10}
        )
        self.engine = create_engine(url, pool_pre_ping=True, connect_args=options)
        self.postgres = self.engine.dialect.name == "postgresql"
        self.meta = MetaData(schema="atlas_employee" if self.postgres else None)
        self.employees = Table(
            "employees",
            self.meta,
            Column("owner", String, primary_key=True),
            Column("team", String, nullable=False),
            Column("active", Boolean, nullable=False),
        )
        self.balances = Table(
            "balances",
            self.meta,
            Column("owner", String, primary_key=True),
            Column("year", Integer, primary_key=True),
            Column("kind", String, primary_key=True),
            Column("days", Integer, nullable=False),
        )
        self.drafts = Table(
            "drafts",
            self.meta,
            Column("id", String, primary_key=True),
            Column("owner", String, nullable=False),
            Column("scope", String, nullable=False),
            Column("details", Text),
            Column("evidence", Text),
            Column("expires", Float),
            Column("status", String),
        )
        self.leaves = Table(
            "leave_requests",
            self.meta,
            Column("id", String, primary_key=True),
            Column("owner", String, nullable=False),
            Column("team", String),
            Column("start", String),
            Column("end", String),
            Column("kind", String),
            Column("days", Integer),
            Column("status", String),
            Column("reason", Text),
        )
        self.turns = Table(
            "agent_turns",
            self.meta,
            Column("id", String, primary_key=True),
            Column("owner", String),
            Column("scope", String),
            Column("chat", String),
            Column("input", Text),
            Column("result", Text),
            Column("updated", Float),
            Column("state", String),
        )
        self.quotas = Table(
            "quotas",
            self.meta,
            Column("owner", String, primary_key=True),
            Column("bucket", Integer, primary_key=True),
            Column("count", Integer, nullable=False),
        )
        self.traces = Table(
            "traces",
            self.meta,
            Column("id", String, primary_key=True),
            Column("owner", String),
            Column("scope", String),
            Column("turn_id", String),
            Column("status", String),
            Column("metrics", Text),
            Column("created", Float),
        )
        self.events = Table(
            "events",
            self.meta,
            Column("id", String, primary_key=True),
            Column("owner", String),
            Column("action", String),
            Column("reference", String),
            Column("created", Float),
        )
        Index(
            "employee_leaves_owner_dates",
            self.leaves.c.owner,
            self.leaves.c.start,
            self.leaves.c.end,
        )
        Index("employee_leaves_team_dates", self.leaves.c.team, self.leaves.c.start)
        Index("employee_turns_owner_updated", self.turns.c.owner, self.turns.c.updated)
        Index(
            "employee_turns_chat_scope", self.turns.c.chat, self.turns.c.owner, self.turns.c.scope
        )
        if not self.postgres:
            if url.startswith("sqlite:///"):
                from pathlib import Path

                Path(url.removeprefix("sqlite:///")).parent.mkdir(parents=True, exist_ok=True)
            self.meta.create_all(self.engine)

    def initialize(self):
        with self.engine.begin() as db:
            if self.postgres:
                db.execute(text("CREATE SCHEMA IF NOT EXISTS atlas_employee"))
                db.execute(text("REVOKE ALL ON SCHEMA atlas_employee FROM PUBLIC"))
            self.meta.create_all(db)
            if self.postgres:
                for table in self.meta.sorted_tables:
                    db.execute(
                        text(f"ALTER TABLE atlas_employee.{table.name} ENABLE ROW LEVEL SECURITY")
                    )
                    db.execute(text(f"REVOKE ALL ON atlas_employee.{table.name} FROM PUBLIC"))

    @contextmanager
    def transaction(self):
        with self.engine.connect() as db:
            try:
                if not self.postgres:
                    db.exec_driver_sql("BEGIN IMMEDIATE")
                yield db
                db.commit()
            except Exception:
                db.rollback()
                raise

    def employee(self, db, owner):
        query = select(self.employees).where(
            self.employees.c.owner == owner, self.employees.c.active.is_(True)
        )
        row = db.execute(query.with_for_update() if self.postgres else query).mappings().first()
        if not row:
            raise HTTPException(403, "Your employee profile is not provisioned or is inactive.")
        return row

    def event(self, db, owner, action, reference):
        db.execute(
            self.events.insert().values(
                id=str(uuid4()),
                owner=owner,
                action=action,
                reference=reference,
                created=time.time(),
            )
        )

    def provision(self, owner, team, year, annual, sick):
        if not owner or not team or min(annual, sick) < 0:
            raise ValueError("An employee, team and nonnegative entitlements are required.")
        with self.transaction() as db:
            row = db.execute(select(self.employees).where(self.employees.c.owner == owner)).first()
            if row:
                db.execute(
                    self.employees.update()
                    .where(self.employees.c.owner == owner)
                    .values(team=team, active=True)
                )
            else:
                db.execute(self.employees.insert().values(owner=owner, team=team, active=True))
            for kind, days in (("annual", annual), ("sick", sick)):
                db.execute(
                    self.balances.delete().where(
                        self.balances.c.owner == owner,
                        self.balances.c.year == year,
                        self.balances.c.kind == kind,
                    )
                )
                db.execute(
                    self.balances.insert().values(owner=owner, year=year, kind=kind, days=days)
                )
            self.event(db, owner, "provision", str(year))

    def balance(self, db, owner, year):
        rows = db.execute(
            select(self.balances).where(
                self.balances.c.owner == owner, self.balances.c.year == year
            )
        ).mappings()
        result = {
            r["kind"]: {"entitlement": r["days"], "reserved": 0, "available": r["days"]}
            for r in rows
        }
        leaves = db.execute(
            select(self.leaves).where(
                self.leaves.c.owner == owner,
                self.leaves.c.start >= f"{year}-01-01",
                self.leaves.c.end <= f"{year}-12-31",
                self.leaves.c.status.in_(["pending", "approved"]),
            )
        ).mappings()
        for row in leaves:
            if row["kind"] in result:
                result[row["kind"]]["reserved"] += row["days"]
                result[row["kind"]]["available"] -= row["days"]
        return {"year": year, "balances": result}

    def get_balance(self, owner, year):
        with self.transaction() as db:
            self.employee(db, owner)
            return self.balance(db, owner, year)

    def calendar(self, owner, details):
        with self.transaction() as db:
            employee = self.employee(db, owner)
            rows = (
                db.execute(
                    select(self.leaves).where(
                        self.leaves.c.team == employee["team"],
                        self.leaves.c.start <= details.end_date.isoformat(),
                        self.leaves.c.end >= details.start_date.isoformat(),
                        self.leaves.c.status.in_(["pending", "approved"]),
                    )
                )
                .mappings()
                .all()
            )
            # Coworker identities, reasons and exact schedules never leave this tool.
            return {
                "start_date": str(details.start_date),
                "end_date": str(details.end_date),
                "own_overlaps": sum(r["owner"] == owner for r in rows),
                "team_overlaps": sum(r["owner"] != owner for r in rows),
            }

    def validate_leave(self, db, owner, details):
        if details.start_date < business_today():
            raise HTTPException(422, "Leave must start today or later.")
        days = weekdays(details)
        balance = self.balance(db, owner, details.start_date.year)["balances"].get(
            details.leave_type
        )
        if not days or not balance or balance["available"] < days:
            raise HTTPException(422, "No working days or insufficient provisioned leave balance.")
        overlap = db.execute(
            select(self.leaves.c.id).where(
                self.leaves.c.owner == owner,
                self.leaves.c.start <= str(details.end_date),
                self.leaves.c.end >= str(details.start_date),
                self.leaves.c.status.in_(["pending", "approved"]),
            )
        ).first()
        if overlap:
            raise HTTPException(409, "These dates overlap an existing leave request.")
        return days

    def draft(self, owner, scope, details, reference, evidence):
        with self.transaction() as db:
            self.employee(db, owner)
            draft_id = str(uuid5(NAMESPACE_URL, reference))
            existing = (
                db.execute(select(self.drafts).where(self.drafts.c.id == draft_id))
                .mappings()
                .first()
            )
            if existing:
                return {
                    "id": draft_id,
                    **details.model_dump(mode="json"),
                    "working_days": weekdays(details),
                    "expires_at": existing["expires"],
                    "status": existing["status"],
                }
            days = self.validate_leave(db, owner, details)
            expiry = time.time() + 900
            db.execute(
                self.drafts.insert().values(
                    id=draft_id,
                    owner=owner,
                    scope=scope,
                    details=details.model_dump_json(),
                    evidence=json.dumps(evidence),
                    expires=expiry,
                    status="awaiting_confirmation",
                )
            )
            self.event(db, owner, "draft", draft_id)
        return {
            "id": draft_id,
            **details.model_dump(mode="json"),
            "working_days": days,
            "expires_at": expiry,
            "status": "awaiting_confirmation",
        }

    def approve(self, owner, scope, draft_id, decision, groups, settings=None):
        with self.transaction() as db:
            employee = self.employee(db, owner)  # lock serializes reservations per employee
            row = (
                db.execute(
                    select(self.drafts).where(
                        self.drafts.c.id == draft_id,
                        self.drafts.c.owner == owner,
                        self.drafts.c.scope == scope,
                    )
                )
                .mappings()
                .first()
            )
            if not row:
                raise HTTPException(404, "Leave draft not found.")
            if row["status"] == "submitted" and decision == "confirm":
                return {"id": draft_id, "status": "pending"}
            if row["status"] == "cancelled" and decision == "cancel":
                return {"id": draft_id, "status": "cancelled"}
            if row["status"] != "awaiting_confirmation" or row["expires"] < time.time():
                raise HTTPException(
                    409, "This draft expired or was already resolved. Prepare a new one."
                )
            if decision == "confirm":
                from atlas.api.knowledge import refresh_saved

                evidence = json.loads(row["evidence"])
                refreshed = refresh_saved({"sources": evidence}, groups, settings)
                if not refreshed.get("sources"):
                    raise HTTPException(409, "The leave policy changed. Prepare a new draft.")
                details = LeaveDetails.model_validate_json(row["details"])
                days = self.validate_leave(db, owner, details)
                db.execute(
                    self.leaves.insert().values(
                        id=draft_id,
                        owner=owner,
                        team=employee["team"],
                        start=str(details.start_date),
                        end=str(details.end_date),
                        kind=details.leave_type,
                        days=days,
                        status="pending",
                        reason=details.reason,
                    )
                )
            db.execute(
                self.drafts.update()
                .where(self.drafts.c.id == draft_id)
                .values(status="submitted" if decision == "confirm" else "cancelled")
            )
            self.event(db, owner, decision, draft_id)
        return {"id": draft_id, "status": "pending" if decision == "confirm" else "cancelled"}

    def draft_status(self, owner, scope, approval):
        with self.transaction() as db:
            self.employee(db, owner)
            row = (
                db.execute(
                    select(self.drafts).where(
                        self.drafts.c.id == approval["id"],
                        self.drafts.c.owner == owner,
                        self.drafts.c.scope == scope,
                    )
                )
                .mappings()
                .first()
            )
            if not row:
                return None
            status = row["status"]
            if status == "awaiting_confirmation" and row["expires"] < time.time():
                status = "expired"
            return {**approval, "status": status}

    def begin(self, owner, scope, request):
        identity = hashlib.sha256(f"{owner}:{request.request_id}".encode()).hexdigest()
        payload = request.model_dump_json()
        chat = request.conversation_id or str(uuid4())
        now = time.time()
        with self.transaction() as db:
            self.employee(db, owner)
            row = (
                db.execute(select(self.turns).where(self.turns.c.id == identity)).mappings().first()
            )
            if row:
                if row["input"] != payload or row["scope"] != scope:
                    raise HTTPException(409, "This request reference belongs to another payload.")
                if row["state"] == "done":
                    return identity, row["chat"], json.loads(row["result"]), []
                if row["state"] == "running" and now - row["updated"] < 180:
                    raise HTTPException(409, "This agent turn is still running.")
                chat = row["chat"]
            bucket = int(now // 3600)
            quota = (
                db.execute(
                    select(self.quotas).where(
                        self.quotas.c.owner == owner, self.quotas.c.bucket == bucket
                    )
                )
                .mappings()
                .first()
            )
            if quota and quota["count"] >= 30:
                raise HTTPException(429, "The hourly agent limit was reached. Try again later.")
            if quota:
                db.execute(
                    self.quotas.update()
                    .where(self.quotas.c.owner == owner, self.quotas.c.bucket == bucket)
                    .values(count=quota["count"] + 1)
                )
            else:
                db.execute(self.quotas.insert().values(owner=owner, bucket=bucket, count=1))
            count = db.execute(
                select(func.count())
                .select_from(self.turns)
                .where(self.turns.c.chat == chat, self.turns.c.owner == owner)
            ).scalar_one()
            if count >= 100 and not row:
                raise HTTPException(422, "Start a new conversation after 100 turns.")
            history = (
                db.execute(
                    select(self.turns)
                    .where(
                        self.turns.c.chat == chat,
                        self.turns.c.owner == owner,
                        self.turns.c.scope == scope,
                        self.turns.c.state == "done",
                    )
                    .order_by(self.turns.c.updated.desc())
                    .limit(3)
                )
                .mappings()
                .all()
            )
            if request.conversation_id and not history and not row:
                raise HTTPException(404, "Agent conversation not found in your access scope.")
            running = db.execute(
                select(self.turns.c.id).where(
                    self.turns.c.chat == chat,
                    self.turns.c.state == "running",
                    self.turns.c.updated > now - 180,
                    self.turns.c.id != identity,
                )
            ).first()
            if running:
                raise HTTPException(409, "Another agent turn is still running.")
            if row:
                db.execute(
                    self.turns.update()
                    .where(self.turns.c.id == identity)
                    .values(state="running", updated=now)
                )
            else:
                db.execute(
                    self.turns.insert().values(
                        id=identity,
                        owner=owner,
                        scope=scope,
                        chat=chat,
                        input=payload,
                        result=None,
                        updated=now,
                        state="running",
                    )
                )
            recent = [json.loads(r["input"])["query"] for r in reversed(history)]
        return identity, chat, None, recent

    def trace(self, trace_id, owner, scope, turn_id, status, steps, usage, latency, error_type):
        metrics = {
            "steps": [{k: s[k] for k in ("tool", "status", "latency_ms")} for s in steps],
            "usage": usage,
            "latency_ms": round(latency, 2),
            "error_type": error_type,
        }
        with self.transaction() as db:
            db.execute(
                self.traces.insert().values(
                    id=trace_id,
                    owner=owner,
                    scope=scope,
                    turn_id=turn_id,
                    status=status,
                    metrics=json.dumps(metrics),
                    created=time.time(),
                )
            )

    def finish(self, turn_id, result=None):
        with self.transaction() as db:
            db.execute(
                self.turns.update()
                .where(self.turns.c.id == turn_id)
                .values(
                    result=json.dumps(result) if result else None,
                    state="done" if result else "failed",
                    updated=time.time(),
                )
            )


@lru_cache(maxsize=4)
def get_store(url):
    return EmployeeStore(url)
