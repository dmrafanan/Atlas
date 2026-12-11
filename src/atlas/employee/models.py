from datetime import date
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator


class LeaveDetails(BaseModel):
    model_config = ConfigDict(extra="forbid")
    start_date: date
    end_date: date
    leave_type: Literal["annual", "sick"]
    reason: str = Field(min_length=3, max_length=500)

    @model_validator(mode="after")
    def dates(self):
        if self.end_date < self.start_date or (self.end_date - self.start_date).days > 60:
            raise ValueError("Choose an ordered date range of at most 61 calendar days.")
        if self.start_date.year != self.end_date.year:
            raise ValueError("Submit separate requests for each calendar year.")
        return self


class AgentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    query: str = Field(min_length=2, max_length=1000)
    request_id: str = Field(pattern=r"^[A-Za-z0-9_-]{8,80}$")
    conversation_id: Optional[str] = Field(default=None, max_length=80)
    mode: Literal["agent", "workflow"] = "agent"
    leave: Optional[LeaveDetails] = None


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    tool: Literal[
        "search_employee_documents",
        "get_leave_balance",
        "check_leave_calendar",
        "submit_leave_request",
        "ask_user",
        "finish",
    ]
    query: str = Field(max_length=1000)
    question: str = Field(max_length=300)


class Approval(BaseModel):
    model_config = ConfigDict(extra="forbid")
    decision: Literal["confirm", "cancel"]
