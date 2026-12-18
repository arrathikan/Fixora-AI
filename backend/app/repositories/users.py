from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.tokens import Identity
from app.models.user import UserProfile


async def provision_profile(session: AsyncSession, identity: Identity) -> UserProfile:
    statement = (
        insert(UserProfile)
        .values(
            identity_issuer=identity.issuer,
            identity_subject=identity.subject,
            email=identity.email,
            display_name=identity.display_name,
            identity_claims_iat=identity.issued_at,
        )
        .on_conflict_do_nothing(
            index_elements=[UserProfile.identity_issuer, UserProfile.identity_subject]
        )
    )
    await session.execute(statement)
    return (
        await session.scalars(
            select(UserProfile)
            .where(
                UserProfile.identity_issuer == identity.issuer,
                UserProfile.identity_subject == identity.subject,
            )
            .with_for_update()
        )
    ).one()
