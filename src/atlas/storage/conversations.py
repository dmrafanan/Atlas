"""Owner- and scope-bound saved knowledge chats, with retry-safe answer turns."""

from __future__ import annotations

import hashlib
import json
import sqlite3
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import List

from fastapi import HTTPException


class Conversations:
    def __init__(self, path: Path):
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.connection() as db:
            db.executescript("""
            CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY, owner TEXT NOT NULL,
              scope TEXT NOT NULL,title TEXT NOT NULL,created_at REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS turns(id TEXT PRIMARY KEY,chat_id TEXT NOT NULL,
              request_id TEXT NOT NULL,query TEXT NOT NULL,result TEXT,state TEXT NOT NULL,
              updated_at REAL NOT NULL,UNIQUE(chat_id,request_id));
            CREATE TABLE IF NOT EXISTS knowledge_audit(id TEXT PRIMARY KEY,actor TEXT NOT NULL,
              action TEXT NOT NULL,document_id TEXT NOT NULL,created_at REAL NOT NULL);
            """)

    @contextmanager
    def connection(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    @staticmethod
    def scope(groups: List[str]) -> str:
        return hashlib.sha256(json.dumps(sorted(set(groups))).encode()).hexdigest()

    def create(self, owner: str, groups: List[str], title: str):
        row = dict(
            id=str(uuid.uuid4()),
            owner=owner,
            scope=self.scope(groups),
            title=title[:100],
            created_at=time.time(),
        )
        with self.connection() as db:
            db.execute("INSERT INTO chats VALUES(:id,:owner,:scope,:title,:created_at)", row)
        return {k: row[k] for k in ("id", "title", "created_at")}

    def list(self, owner: str, groups: List[str]):
        with self.connection() as db:
            return [
                dict(r)
                for r in db.execute(
                    "SELECT id,title,created_at FROM chats WHERE owner=? AND scope=? "
                    "ORDER BY created_at DESC LIMIT 100",
                    (owner, self.scope(groups)),
                )
            ]

    def check(self, db, chat_id: str, owner: str, groups: List[str]):
        row = db.execute(
            "SELECT id,title,created_at FROM chats WHERE id=? AND owner=? AND scope=?",
            (chat_id, owner, self.scope(groups)),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Conversation not found.")
        return dict(row)

    def get(self, chat_id: str, owner: str, groups: List[str]):
        with self.connection() as db:
            row = self.check(db, chat_id, owner, groups)
            turns = db.execute(
                "SELECT query,result,state FROM turns WHERE chat_id=? "
                "ORDER BY updated_at,id LIMIT 200",
                (chat_id,),
            ).fetchall()
        row["turns"] = [
            dict(
                query=t["query"],
                result=json.loads(t["result"]) if t["result"] else None,
                state=t["state"],
            )
            for t in turns
        ]
        return row

    def begin(self, chat_id: str, owner: str, groups: List[str], request_id: str, query: str):
        now = time.time()
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            self.check(db, chat_id, owner, groups)
            existing = db.execute(
                "SELECT * FROM turns WHERE chat_id=? AND request_id=?", (chat_id, request_id)
            ).fetchone()
            if existing:
                if existing["query"] != query:
                    raise HTTPException(409, "This reference was used for another question.")
                if existing["state"] == "done":
                    return json.loads(existing["result"]), ""
                if existing["state"] == "running" and now - existing["updated_at"] < 120:
                    raise HTTPException(409, "This answer is still being generated.")
            if db.execute(
                "SELECT id FROM turns WHERE chat_id=? AND state='running' "
                "AND updated_at>? AND request_id<>?",
                (chat_id, now - 120, request_id),
            ).fetchone():
                raise HTTPException(409, "Another answer is still being generated.")
            count = db.execute("SELECT COUNT(*) FROM turns WHERE chat_id=?", (chat_id,))
            if count.fetchone()[0] >= 100:
                raise HTTPException(422, "Start a new conversation after 100 questions.")
            previous = db.execute(
                "SELECT query FROM turns WHERE chat_id=? AND state='done' "
                "ORDER BY updated_at DESC LIMIT 3",
                (chat_id,),
            ).fetchall()
            db.execute(
                "INSERT INTO turns VALUES(?,?,?,?,NULL,'running',?) "
                "ON CONFLICT(chat_id,request_id) DO UPDATE SET state='running',updated_at=?",
                (str(uuid.uuid4()), chat_id, request_id, query, now, now),
            )
        return None, "\n".join(row["query"] for row in reversed(previous))[-2000:]

    def finish(self, chat_id: str, request_id: str, result=None):
        with self.connection() as db:
            db.execute(
                "UPDATE turns SET result=?,state=?,updated_at=? WHERE chat_id=? AND request_id=?",
                (
                    json.dumps(result) if result else None,
                    "done" if result else "failed",
                    time.time(),
                    chat_id,
                    request_id,
                ),
            )

    def delete(self, chat_id: str, owner: str, groups: List[str]):
        with self.connection() as db:
            self.check(db, chat_id, owner, groups)
            db.execute("DELETE FROM turns WHERE chat_id=?", (chat_id,))
            db.execute("DELETE FROM chats WHERE id=?", (chat_id,))

    def document_changed(self, actor: str, action: str, document_id: str):
        with self.connection() as db:
            db.execute(
                "INSERT INTO knowledge_audit VALUES(?,?,?,?,?)",
                (str(uuid.uuid4()), actor, action, document_id, time.time()),
            )
            rows = db.execute("SELECT id,result FROM turns WHERE result IS NOT NULL").fetchall()
            for row in rows:
                result = json.loads(row["result"])
                if any(s["document_id"] == document_id for s in result.get("sources", [])):
                    result.update(
                        answer="The sources for this answer changed. Please ask again.",
                        sources=[],
                        citations=[],
                        state="insufficient_evidence",
                    )
                    db.execute(
                        "UPDATE turns SET result=? WHERE id=?", (json.dumps(result), row["id"])
                    )
