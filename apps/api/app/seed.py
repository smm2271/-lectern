import os
from argon2 import PasswordHasher
from sqlalchemy import select
from .db import Session
from .models import User

if __name__ == "__main__":
    password = os.environ.get("SEED_PASSWORD")
    if not password or len(password) < 12:
        raise SystemExit("SEED_PASSWORD 必須至少 12 字元")
    username = os.environ.get("SEED_USERNAME", "teacher")
    with Session.begin() as db:
        if db.scalar(select(User).where(User.username == username)):
            print("帳號已存在，未覆寫")
        else:
            db.add(
                User(username=username, password_hash=PasswordHasher().hash(password))
            )
            print("作者帳號已建立")
