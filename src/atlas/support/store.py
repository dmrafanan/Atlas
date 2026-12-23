from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4


class SupportStore:
    def __init__(self, path: Path, seed_path: Path):
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.seed = json.loads(seed_path.read_text(encoding="utf-8"))
        with self.connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS orders (
                    id TEXT PRIMARY KEY, customer_id TEXT NOT NULL, payload TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS tickets (
                    id TEXT PRIMARY KEY, customer_id TEXT NOT NULL, order_id TEXT,
                    kind TEXT NOT NULL, summary TEXT NOT NULL, status TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
                CREATE UNIQUE INDEX IF NOT EXISTS one_return_per_order
                    ON tickets(order_id) WHERE kind = 'return';
                CREATE TABLE IF NOT EXISTS cases (
                    id TEXT PRIMARY KEY, customer_id TEXT NOT NULL, state TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
                CREATE TABLE IF NOT EXISTS turns (
                    request_id TEXT PRIMARY KEY, case_id TEXT NOT NULL,
                    payload TEXT NOT NULL, status TEXT NOT NULL, result TEXT,
                    started_at REAL NOT NULL);
                CREATE TABLE IF NOT EXISTS messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, case_id TEXT NOT NULL,
                    request_id TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE(request_id, role));
                CREATE TABLE IF NOT EXISTS case_tickets (
                    case_id TEXT NOT NULL, kind TEXT NOT NULL, order_id TEXT NOT NULL,
                    ticket_id TEXT NOT NULL, PRIMARY KEY(case_id,kind,order_id));
            """)
            for customer in self.seed["customers"]:
                db.execute("INSERT OR IGNORE INTO customers VALUES (?, ?)",
                           (customer["id"], json.dumps(customer)))
            for order in self.seed["orders"]:
                db.execute("INSERT OR IGNORE INTO orders VALUES (?, ?, ?)",
                           (order["id"], order["customer_id"], json.dumps(order)))

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def snapshot(self) -> dict:
        with self.connect() as db:
            return {
                "store": self.seed["store"], "company": self.seed["company"],
                "demo_date": self.seed["demo_date"], "provenance": self.seed["provenance"],
                "customers": [json.loads(r[0]) for r in db.execute(
                    "SELECT payload FROM customers ORDER BY id")],
                "orders": [json.loads(r[0]) for r in db.execute(
                    "SELECT payload FROM orders ORDER BY id")],
                "tickets": [dict(r) for r in db.execute(
                    "SELECT * FROM tickets ORDER BY created_at DESC, id")],
            }

    def order(self, order_id: str, customer_id: str) -> dict:
        with self.connect() as db:
            row = db.execute("SELECT payload FROM orders WHERE id=? AND customer_id=?",
                             (order_id, customer_id)).fetchone()
        if row is None:
            raise ValueError("This order was not found for the selected demo customer.")
        return json.loads(row[0])

    def ticket(self, customer_id: str, order_id, kind: str, summary: str, case_id=None) -> dict:
        if order_id:
            self.order(order_id, customer_id)
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT 1 FROM customers WHERE id=?", (customer_id,)).fetchone():
                raise ValueError("Choose a valid demo customer.")
            if case_id:
                if not db.execute("SELECT 1 FROM cases WHERE id=? AND customer_id=?",
                                  (case_id, customer_id)).fetchone():
                    raise ValueError("Case not found for this demo customer.")
                linked = db.execute(
                    "SELECT t.* FROM tickets t JOIN case_tickets c ON t.id=c.ticket_id "
                    "WHERE c.case_id=? AND c.kind=? AND c.order_id=?",
                    (case_id, kind, order_id or ""),
                ).fetchone()
                if linked:
                    return dict(linked)
                # A safety handoff can precede identification of the order.
                # Bind only an open, unassigned ticket exclusive to this case.
                if kind == "handoff" and order_id:
                    unassigned = db.execute(
                        "SELECT t.id FROM tickets t JOIN case_tickets c ON t.id=c.ticket_id "
                        "WHERE c.case_id=? AND c.kind='handoff' AND c.order_id='' "
                        "AND t.customer_id=? AND t.status='open' AND t.order_id IS NULL "
                        "AND NOT EXISTS (SELECT 1 FROM case_tickets other "
                        "WHERE other.ticket_id=t.id AND other.case_id!=c.case_id)",
                        (case_id, customer_id),
                    ).fetchone()
                    if unassigned:
                        ticket_id = unassigned["id"]
                        db.execute("UPDATE tickets SET order_id=? WHERE id=?",
                                   (order_id, ticket_id))
                        db.execute("UPDATE case_tickets SET order_id=? WHERE ticket_id=?",
                                   (order_id, ticket_id))
                        return dict(db.execute("SELECT * FROM tickets WHERE id=?",
                                               (ticket_id,)).fetchone())
            if kind == "return":
                existing = db.execute(
                    "SELECT * FROM tickets WHERE order_id=? AND kind='return'", (order_id,)
                ).fetchone()
                if existing:
                    if case_id:
                        db.execute("INSERT OR IGNORE INTO case_tickets VALUES(?,?,?,?)",
                                   (case_id, kind, order_id or "", existing["id"]))
                    return dict(existing)
            else:
                existing = db.execute(
                    "SELECT * FROM tickets WHERE customer_id=? AND kind=? AND summary=? "
                    "AND COALESCE(order_id, '')=? AND status='open'",
                    (customer_id, kind, summary[:1000], order_id or ""),
                ).fetchone()
                if existing:
                    if case_id:
                        db.execute("INSERT OR IGNORE INTO case_tickets VALUES(?,?,?,?)",
                                   (case_id, kind, order_id or "", existing["id"]))
                    return dict(existing)
            ticket_id = f"TKT-{uuid4().hex[:10].upper()}"
            status = "draft" if kind == "return" else "open"
            db.execute(
                "INSERT INTO tickets(id,customer_id,order_id,kind,summary,status) "
                "VALUES(?,?,?,?,?,?)",
                (ticket_id, customer_id, order_id, kind, summary[:1000], status),
            )
            if case_id:
                db.execute("INSERT INTO case_tickets VALUES(?,?,?,?)",
                           (case_id, kind, order_id or "", ticket_id))
            return dict(db.execute("SELECT * FROM tickets WHERE id=?", (ticket_id,)).fetchone())

    def confirm_return(self, ticket_id: str, customer_id: str) -> dict:
        with self.connect() as db:
            row = db.execute(
                "SELECT * FROM tickets WHERE id=? AND customer_id=? AND kind='return'",
                (ticket_id, customer_id),
            ).fetchone()
            if row is None:
                raise ValueError("Return draft not found for this demo customer.")
            if row["status"] == "draft":
                db.execute("UPDATE tickets SET status='pending_review' WHERE id=?", (ticket_id,))
            return dict(db.execute("SELECT * FROM tickets WHERE id=?", (ticket_id,)).fetchone())

    def cases(self, customer_id: str) -> list:
        with self.connect() as db:
            return [{**dict(r), "state": json.loads(r["state"])} for r in db.execute(
                "SELECT * FROM cases WHERE customer_id=? ORDER BY updated_at DESC, rowid DESC",
                (customer_id,),
            )]

    def case(self, case_id: str, customer_id: str) -> dict:
        with self.connect() as db:
            row = db.execute("SELECT * FROM cases WHERE id=? AND customer_id=?",
                             (case_id, customer_id)).fetchone()
            if row is None:
                raise ValueError("Case not found for this demo customer.")
            messages = [dict(r) for r in db.execute(
                "SELECT * FROM messages WHERE case_id=? ORDER BY id", (case_id,))]
            turns = [json.loads(r[0]) for r in db.execute(
                "SELECT result FROM turns WHERE case_id=? AND status='completed' "
                "ORDER BY rowid", (case_id,))]
            pending = db.execute(
                "SELECT request_id,payload FROM turns WHERE case_id=? AND status!='completed' "
                "AND rowid > COALESCE((SELECT MAX(rowid) FROM turns "
                "WHERE case_id=? AND status='completed'),0) ORDER BY rowid DESC LIMIT 1",
                (case_id, case_id),
            ).fetchone()
        # Ticket state can change through the separate confirmation endpoint.
        tickets = {t["id"]: t for t in self.snapshot()["tickets"]}
        for turn in turns:
            for field in ("return_draft", "ticket"):
                if turn.get(field):
                    turn[field] = tickets.get(turn[field]["id"], turn[field])
        return {**dict(row), "state": json.loads(row["state"]),
                "messages": messages, "turns": turns,
                "pending_turn": ({**json.loads(pending["payload"]),
                                  "request_id": pending["request_id"]} if pending else None)}

    def begin_turn(self, request_id: str, case_id, customer_id: str, payload: dict) -> dict:
        """Claim a turn atomically; never hold a transaction during provider calls."""
        from time import time

        encoded = json.dumps(payload, sort_keys=True)
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            previous = db.execute("SELECT * FROM turns WHERE request_id=?",
                                  (request_id,)).fetchone()
            if previous:
                if previous["payload"] != encoded:
                    raise ValueError("This request ID was already used for a different message.")
                case_id = previous["case_id"]
            if case_id:
                row = db.execute("SELECT * FROM cases WHERE id=? AND customer_id=?",
                                 (case_id, customer_id)).fetchone()
                if row is None:
                    raise ValueError("Case not found for this demo customer.")
                state = json.loads(row["state"])
            else:
                if not db.execute("SELECT 1 FROM customers WHERE id=?", (customer_id,)).fetchone():
                    raise ValueError("Choose a valid demo customer.")
                case_id = f"CASE-{uuid4().hex[:12].upper()}"
                state = {"status": "active", "intent": "support", "issue": "",
                         "order_id": "", "missing_fields": [], "ticket_ids": []}
                db.execute("INSERT INTO cases(id,customer_id,state) VALUES(?,?,?)",
                           (case_id, customer_id, json.dumps(state)))
            if previous and previous["status"] == "completed":
                return {"case_id": case_id, "state": state,
                        "replay": json.loads(previous["result"])}
            # A crashed worker cannot permanently lock a case. The agent's own
            # deadline is 90 seconds; allow an additional recovery margin.
            db.execute("UPDATE turns SET status='failed' WHERE case_id=? "
                       "AND status='running' AND started_at<?", (case_id, time() - 180))
            if db.execute("SELECT 1 FROM turns WHERE case_id=? AND status='running'",
                          (case_id,)).fetchone():
                raise ValueError("This case is still processing a message. Please retry shortly.")
            if previous:
                db.execute("UPDATE turns SET status='running',started_at=? WHERE request_id=?",
                           (time(), request_id))
            else:
                db.execute("INSERT INTO turns VALUES(?,?,?,'running',NULL,?)",
                           (request_id, case_id, encoded, time()))
                db.execute("INSERT INTO messages(case_id,request_id,role,text) VALUES(?,?,?,?)",
                           (case_id, request_id, "customer", payload["query"]))
        return {"case_id": case_id, "state": state, "replay": None}

    def finish_turn(self, request_id: str, case_id: str, state: dict, result: dict):
        with self.connect() as db:
            db.execute("UPDATE cases SET state=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
                       (json.dumps(state), case_id))
            db.execute("UPDATE turns SET status='completed',result=? WHERE request_id=?",
                       (json.dumps(result), request_id))
            db.execute("INSERT INTO messages(case_id,request_id,role,text) VALUES(?,?,?,?)",
                       (case_id, request_id, "assistant", result["answer"]))

    def fail_turn(self, request_id: str):
        with self.connect() as db:
            db.execute("UPDATE turns SET status='failed' WHERE request_id=?", (request_id,))
