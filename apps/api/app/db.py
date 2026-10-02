import os
from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker


class Base(DeclarativeBase):
    pass


engine = create_engine(
    os.environ.get(
        "DATABASE_URL", "postgresql+psycopg://lectern:lectern@localhost:5432/lectern"
    ),
    pool_pre_ping=True,
)
Session = sessionmaker(engine, expire_on_commit=False)
