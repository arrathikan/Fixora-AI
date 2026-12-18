from fastapi import HTTPException, Request
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import reject
from app.auth.tokens import Identity
from app.models.user import UserProfile
from app.repositories.users import provision_profile
from app.schemas.users import ProfileInfo, ProfilePatch


async def active_profile(
    request: Request, session: AsyncSession, identity: Identity
) -> UserProfile:
    """Resolve and lock the active profile within the caller's transaction."""
    profile = await provision_profile(session, identity)
    if profile.account_status != "active":
        raise reject(request, "account_disabled", 403)

    # A still-valid older token must not overwrite newer verified email claims.
    if identity.issued_at > profile.identity_claims_iat:
        profile.email = identity.email
        profile.identity_claims_iat = identity.issued_at
    return profile


async def access_profile(
    request: Request, session: AsyncSession, identity: Identity, patch: ProfilePatch | None = None
) -> ProfileInfo:
    try:
        async with session.begin():
            profile = await active_profile(request, session, identity)

            if patch is not None:
                for field, value in patch.model_dump(exclude_unset=True).items():
                    setattr(profile, field, value)

            await session.flush()
            await session.refresh(profile)
            return ProfileInfo(
                id=profile.id,
                identity_issuer=profile.identity_issuer,
                identity_subject=profile.identity_subject,
                email=profile.email,
                display_name=profile.display_name,
                preferred_language=profile.preferred_language,
                account_status=profile.account_status,
                created_at=profile.created_at,
                updated_at=profile.updated_at,
                roles=identity.roles,
            )
    except SQLAlchemyError:
        raise HTTPException(status_code=503) from None
