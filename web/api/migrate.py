import os

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from api.db import migrate


def main() -> None:
    url = os.environ.get("DATABASE_URL", "").strip()
    if url == "":
        print("migrate: nothing to do")
        return
    pool = ConnectionPool(url, min_size=1, max_size=1, kwargs={"row_factory": dict_row}, open=True)
    try:
        migrate(pool)
    finally:
        pool.close()


if __name__ == "__main__":
    main()
