"""Check the configured database without changing data."""

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.database import engine


def main() -> int:
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1")).one()
    except SQLAlchemyError:
        print("Database connection failed. Check the configured database and credentials.")
        return 1
    finally:
        engine.dispose()

    print("Kezza database connected.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
