# Async SQLAlchemy engine and session factory; exposes get_db dependency for FastAPI.
import os
from typing import AsyncGenerator
from urllib.parse import quote_plus

from dotenv import load_dotenv
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

load_dotenv()

# Build the connection URL at runtime so special characters in the password
# (: and @) are percent-encoded by quote_plus rather than embedded raw.
_password = quote_plus(os.getenv("DB_PASSWORD", ""))
DATABASE_URL = (
    f"postgresql+asyncpg://{os.getenv('DB_USER')}:{_password}"
    f"@{os.getenv('DB_HOST')}:{os.getenv('DB_PORT')}/{os.getenv('DB_NAME')}"
)

# The browser abandons API calls after 12s. Without these, asyncpg waits up
# to 60s on a wrong host, so a config mistake looked like "Can't reach the
# API" instead of a logged error. Both stay well under the browser limit.
DB_CONNECT_TIMEOUT_S = 8
DB_COMMAND_TIMEOUT_S = 10

# statement_cache_size=0: Supabase's connection pooler doesn't support
# asyncpg's prepared-statement cache across pooled connections.
CONNECT_ARGS = {
    "statement_cache_size": 0,
    "timeout": DB_CONNECT_TIMEOUT_S,
    "command_timeout": DB_COMMAND_TIMEOUT_S,
}


def make_engine(url: str, connect_timeout: float = DB_CONNECT_TIMEOUT_S):
    return create_async_engine(
        url,
        echo=False,
        pool_pre_ping=True,
        pool_timeout=DB_CONNECT_TIMEOUT_S,
        connect_args={**CONNECT_ARGS, "timeout": connect_timeout},
    )


engine = make_engine(DATABASE_URL)

async_session: async_sessionmaker[AsyncSession] = async_sessionmaker(
    engine, class_=AsyncSession, expire_on_commit=False
)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with async_session() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
