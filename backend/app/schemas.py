from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .config import office_today
from .models import CATEGORIES, WORK_STATUSES

Category = Literal[CATEGORIES]
WorkStatus = Literal[WORK_STATUSES]


class Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class LoginIn(BaseModel):
    email: str = Field(max_length=200)
    password: str = Field(min_length=1, max_length=200)


class UserOut(Out):
    id: int
    name: str
    email: str
    role: str


class Ref(Out):
    id: int
    name: str


class TaskIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    client_id: int
    category: Category
    description: str = Field(min_length=3, max_length=4000)
    work_date: date
    minutes: int = Field(ge=1, le=1440)
    work_status: WorkStatus
    remarks: str = Field(default="", max_length=2000)

    @field_validator("work_date")
    @classmethod
    def not_future(cls, v: date) -> date:
        if v > office_today():
            raise ValueError("Date cannot be in the future")
        if v.year < 2000:
            raise ValueError("Date is too old")
        return v


class TaskCreate(TaskIn):
    submit: bool = False


class TaskUpdate(TaskIn):
    version: int
    submit: bool = False


class VersionIn(BaseModel):
    version: int


class ReviewIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    version: int
    comment: str = Field(default="", max_length=2000)


class TaskOut(Out):
    id: int
    employee: Ref
    client: Ref
    category: str
    description: str
    work_date: date
    minutes: int
    work_status: str
    remarks: str
    review_status: str | None
    review_comment: str | None
    reviewed_by: Ref | None
    reviewed_at: datetime | None
    submitted_at: datetime | None
    created_at: datetime
    updated_at: datetime
    version: int


class EventOut(Out):
    id: int
    action: str
    actor: Ref
    comment: str | None
    version: int
    created_at: datetime


class RevisionOut(Out):
    version: int
    snapshot: dict
    edited_by: Ref
    created_at: datetime


class TaskDetail(TaskOut):
    events: list[EventOut]
    revisions: list[RevisionOut]


class TaskPage(BaseModel):
    items: list[TaskOut]
    total: int
