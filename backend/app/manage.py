"""Office administration until the Phase 2 screens exist.

python -m app.manage create-user --role admin --name "A. Sharma" --user-id CAADMIN01
python -m app.manage add-client "Client name"
python -m app.manage add-clients          (paste one name per line, then Ctrl+D)
"""
import argparse
import getpass
import sys

from sqlalchemy import select

from .db import SessionLocal
from .models import ROLES, Client, User
from .security import audit, hasher


def main() -> None:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)
    u = sub.add_parser("create-user")
    u.add_argument("--role", choices=ROLES, required=True)
    u.add_argument("--name", required=True)
    u.add_argument("--user-id", required=True)
    c = sub.add_parser("add-client")
    c.add_argument("name")
    sub.add_parser("add-clients")
    args = parser.parse_args()

    with SessionLocal() as db:
        if args.cmd == "add-clients":
            names = dict.fromkeys(line.strip() for line in sys.stdin if line.strip())
            existing = {n.lower() for n in db.scalars(select(Client.name))}
            new = []
            for name in names:
                if name.lower() not in existing:
                    existing.add(name.lower())
                    new.append(Client(name=name))
            db.add_all(new)
            audit(db, None, None, "cli.add-clients", "clients", count=len(new))
            db.commit()
            print(f"Added {len(new)}, skipped {len(names) - len(new)} already present")
            return
        if args.cmd == "create-user":
            user_id = args.user_id.strip().upper()
            if db.scalar(select(User).where(User.user_id == user_id)):
                sys.exit("That User ID already exists")
            password = getpass.getpass("Password (min 10 characters): ")
            if len(password) < 10 or password != getpass.getpass("Repeat password: "):
                sys.exit("Passwords must match and be at least 10 characters")
            row = User(user_id=user_id, name=args.name, role=args.role,
                       password_hash=hasher.hash(password))
        else:
            row = Client(name=args.name.strip())
        db.add(row)
        db.flush()
        audit(db, None, None, f"cli.{args.cmd}", row.__tablename__, row.id)
        db.commit()
        print("Done")


if __name__ == "__main__":
    main()
