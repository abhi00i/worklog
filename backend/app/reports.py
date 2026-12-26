"""Excel / PDF reports and the CA's records export."""
import io
import json
from datetime import date
from typing import Literal
from xml.sax.saxutils import escape

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Table, TableStyle
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import payments
from .db import Base, get_db
from .models import Task, User
from .office import attendance_rows
from .schemas import TaskOut
from .security import audit, current_user, require_admin

router = APIRouter(prefix="/api", tags=["reports"])


def work_tasks(db, user, start, end, employee_id, client_id, category, work_status=None):
    q = select(Task).where(Task.work_date.between(start, end))
    if user.role != "admin":
        q = q.where(Task.employee_id == user.id)
    else:
        q = q.where(Task.review_status.is_not(None))
        if employee_id:
            q = q.where(Task.employee_id == employee_id)
    if client_id:
        q = q.where(Task.client_id == client_id)
    if category:
        q = q.where(Task.category == category)
    if work_status:
        q = q.where(Task.work_status == work_status)
    return db.scalars(q.order_by(Task.work_date, Task.employee_id, Task.id)).unique().all()


def worksheet(db, user, *filters):
    tasks = work_tasks(db, user, *filters)
    head = ["Date", "Employee", "Client", "Category", "Description", "Hours", "Work status",
            "Review", "Remarks"]
    body = [[t.work_date.isoformat(), t.employee.name, t.client.name, t.category,
             t.description, round(t.minutes / 60, 2), t.work_status,
             t.review_status or "Not submitted", t.remarks] for t in tasks]
    body.append(["Total", "", "", "", "", round(sum(t.minutes for t in tasks) / 60, 2),
                 "", "", ""])
    return head, body


def table_for(kind, db, user, start, end, employee_id, client_id, category, work_status):
    if kind == "worksheet":
        return worksheet(db, user, start, end, employee_id, client_id, category, work_status)
    if kind == "attendance":
        head = ["Date", "Employee", "Status", "Arrival", "Timing", "Remarks"]
        return head, [[r["day"], r["employee"], "Present" if r["present"] else "Absent",
                       r["arrival"] or "", ("Regular" if r["regular"] else "Custom")
                       if r["present"] else "", r["remarks"]]
                      for r in attendance_rows(db, user, start, end, employee_id)]
    head = ["Invoice", "Client", "Invoice date", "Due date", "Amount", "Paid", "Balance",
            "Status", "Assigned to"]
    return head, [[r["number"], r["client"], r["invoice_date"], r["due_date"], r["amount"],
                   r["paid"], r["balance"], r["status"], r["assigned_to"] or ""]
                  for r in payments.rows(db, user)]


def safe(v):
    """Stop spreadsheet formula injection from typed text."""
    return "'" + v if isinstance(v, str) and v[:1] in "=+-@" else v


@router.get("/export/{kind}")
def export(kind: Literal["worksheet", "attendance", "payments"], format: Literal["xlsx", "pdf"],
           start: date, end: date, employee_id: int | None = None, client_id: int | None = None,
           category: str | None = None, work_status: str | None = None,
           db: Session = Depends(get_db),
           user: User = Depends(current_user)):
    if not 0 <= (end - start).days <= 370:
        raise HTTPException(422, "Choose a range of one year or less")
    head, body = table_for(kind, db, user, start, end, employee_id, client_id, category,
                           work_status)
    buffer = io.BytesIO()
    if format == "xlsx":
        wb = Workbook()
        ws = wb.active
        ws.title = kind.title()
        ws.append(head)
        for row in body:
            ws.append([safe(v) for v in row])
        for cell in ws[1]:
            cell.font = Font(bold=True)
        for i, name in enumerate(head):
            letter = chr(65 + i)
            ws.column_dimensions[letter].width = 45 if name in ("Description", "Remarks") else 18
            for cell in ws[letter]:
                cell.alignment = Alignment(wrap_text=True, vertical="top")
        ws.freeze_panes = "A2"
        wb.save(buffer)
        media = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    else:
        style = getSampleStyleSheet()["BodyText"]
        style.fontSize, style.leading = 8, 10
        doc = SimpleDocTemplate(buffer, pagesize=landscape(A4), leftMargin=24, rightMargin=24)
        wide = {"Description": 3, "Remarks": 2, "Client": 1.5}
        weights = [wide.get(h, 1) for h in head]
        data = [[Paragraph(escape(str(v)), style) for v in row] for row in [head, *body]]
        table = Table(data, repeatRows=1,
                      colWidths=[doc.width * w / sum(weights) for w in weights])
        table.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.4, colors.grey),
                                   ("BACKGROUND", (0, 0), (-1, 0), colors.lightgrey),
                                   ("VALIGN", (0, 0), (-1, -1), "TOP")]))
        period = "" if kind == "payments" else f": {start} to {end}"
        doc.build([Paragraph(f"{kind.title()} report{period}",
                             getSampleStyleSheet()["Title"]), table])
        media = "application/pdf"
    return Response(buffer.getvalue(), media_type=media, headers={
        "Content-Disposition": f'attachment; filename="{kind}-{start}-to-{end}.{format}"'})


@router.get("/worksheet", response_model=list[TaskOut])
def worksheet_entries(start: date, end: date, employee_id: int | None = None,
                      client_id: int | None = None, category: str | None = None,
                      work_status: str | None = None, db: Session = Depends(get_db),
                      user: User = Depends(current_user)):
    if not 0 <= (end - start).days <= 31:
        raise HTTPException(422, "Choose a range of up to one month")
    return work_tasks(db, user, start, end, employee_id, client_id, category, work_status)


@router.get("/records-export")
def records_export(request: Request, db: Session = Depends(get_db),
                   admin: User = Depends(require_admin)):
    """A readable copy of every record (no password hashes). Restores use the database backup."""
    data = {t.name: [{k: v for k, v in r._mapping.items() if k not in ("password_hash", "auth", "p256dh")}
                     for r in db.execute(t.select())] for t in Base.metadata.sorted_tables
            if t.name not in ("push_keys", "push_subscriptions")}
    audit(db, request, admin.id, "records.exported", "database")
    db.commit()
    return Response(json.dumps(data, default=str, indent=1), media_type="application/json",
                    headers={"Content-Disposition": 'attachment; filename="worklog-records.json"'})
