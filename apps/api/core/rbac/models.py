"""Authentication and RBAC models.

Model: users hold roles, roles hold permissions, permissions are static code-defined
keys of the form ``module.resource.action``. There is no direct user→permission grant
and no role inheritance — composition only.

See docs/02-architecture/auth-and-rbac.md.
"""

import uuid

from django.contrib.auth.models import AbstractBaseUser, BaseUserManager, PermissionsMixin
from django.db import models
from django.utils import timezone

from core.rbac.registry import PermissionScope
from core.tenancy.managers import AllTenantsManager
from core.tenancy.models import TenantOwnedModel, TimestampedModel


class RecordScope(models.TextChoices):
    """Record-level constraint attached to a user's role assignment."""

    OWN = "own", "Own records only"
    ASSIGNED = "assigned", "Assigned classes/sections/subjects"
    CAMPUS = "campus", "One campus"
    ALL = "all", "Whole tenant"


class UserManager(BaseUserManager):
    """Manager for the custom user model.

    Deliberately unfiltered: authentication must find the user *before* a tenant
    context exists, so tenant scoping is applied by the middleware and RLS, not here.
    """

    use_in_migrations = True

    def create_user(self, email, password=None, **extra):
        if not email:
            raise ValueError("Users must have an email address.")
        user = self.model(email=self.normalize_email(email), **extra)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_superuser(self, email, password=None, **extra):
        extra.setdefault("is_staff", True)
        extra.setdefault("is_superuser", True)
        extra.setdefault("is_platform", True)
        extra.setdefault("is_active", True)
        return self.create_user(email, password, **extra)


class User(AbstractBaseUser, PermissionsMixin, TimestampedModel):
    """A principal. Belongs to exactly one tenant, or to the platform scope.

    ``tenant`` is nullable because platform staff have no tenant; every tenant
    member has it set and the middleware derives the RLS context from it.
    """

    email = models.EmailField(max_length=254)
    # NULL rather than "" is load-bearing: the partial unique index below treats
    # every NULL as distinct, so many users can lack a username while the ones that
    # have it stay unique per tenant.
    username = models.CharField(  # noqa: DJ001
        max_length=150,
        null=True,
        blank=True,
        help_text="School-issued login for students without email.",
    )
    tenant = models.ForeignKey(
        "tenancy.Tenant",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="users",
    )
    first_name = models.CharField(max_length=100, blank=True)
    last_name = models.CharField(max_length=100, blank=True)
    phone = models.CharField(max_length=32, blank=True)
    is_active = models.BooleanField(default=True)
    is_staff = models.BooleanField(default=False, help_text="Django admin access only.")
    is_platform = models.BooleanField(
        default=False, help_text="Platform-scope principal (no tenant)."
    )
    mfa_enabled = models.BooleanField(default=False)
    # The TOTP secret, encrypted with core.integrations.crypto (never stored in clear). Set at
    # enrolment; ``mfa_enabled`` turns on only once a code from it is confirmed.
    mfa_secret = models.BinaryField(null=True, blank=True, editable=False)
    # The TOTP time step of the last accepted code; an equal or older one is a replay.
    mfa_last_timecode = models.BigIntegerField(null=True, blank=True)
    # Consecutive wrong second-factor codes, and the lockout they trigger (core/rbac/mfa.py).
    # In the row rather than the cache: production Redis evicts (allkeys-lru), and the row
    # lock replay prevention already takes serialises concurrent attempts.
    mfa_failed_attempts = models.PositiveSmallIntegerField(default=0, db_default=0)
    mfa_locked_until = models.DateTimeField(null=True, blank=True)
    # Consecutive wrong passwords at sign-in, and the last one's time; a lock's end is worked out
    # from the two (core/rbac/password_lockout.py). In the row for the same reason as those above.
    password_failed_attempts = models.PositiveSmallIntegerField(default=0, db_default=0)
    password_last_failed_at = models.DateTimeField(null=True, blank=True)
    last_login_ip = models.GenericIPAddressField(null=True, blank=True)

    objects = UserManager()

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = []

    class Meta:
        db_table = "users"
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "email"],
                name="users_unique_email_per_tenant",
                condition=models.Q(deleted_at__isnull=True),
            ),
            models.UniqueConstraint(
                fields=["tenant", "username"],
                name="users_unique_username_per_tenant",
                condition=models.Q(deleted_at__isnull=True, username__isnull=False),
            ),
            # A principal is either platform-scope or tenant-scoped, never both/neither.
            models.CheckConstraint(
                condition=(
                    models.Q(is_platform=True, tenant__isnull=True)
                    | models.Q(is_platform=False, tenant__isnull=False)
                ),
                name="users_platform_xor_tenant",
            ),
        ]
        indexes = [models.Index(fields=["tenant", "is_active"])]

    def __str__(self) -> str:
        return self.email

    def get_full_name(self) -> str:
        return f"{self.first_name} {self.last_name}".strip() or self.email


class Permission(models.Model):
    """A static permission key. Platform-owned: synced from the registry, never tenant-editable.

    ``scope`` says who may hold the key (ADR-0036): a school's roles (``tenant``) or the
    platform roles (``platform``). Every grant path filters on it.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    key = models.CharField(max_length=120, unique=True, help_text="module.resource.action")
    module = models.CharField(max_length=40, db_index=True)
    resource = models.CharField(max_length=60)
    action = models.CharField(max_length=30)
    description = models.CharField(max_length=255, blank=True)
    scope = models.CharField(
        max_length=10,
        choices=PermissionScope.choices,
        default=PermissionScope.TENANT,
        db_default=PermissionScope.TENANT,
    )

    objects = models.Manager()

    class Meta:
        db_table = "permissions"
        ordering = ["module", "resource", "action"]

    def __str__(self) -> str:
        return self.key


class Role(TimestampedModel):
    """A named set of permissions.

    Default roles are platform-seeded and shared (``tenant`` is null); custom roles
    are tenant-created. Hence tenant is nullable and this model does not extend
    TenantOwnedModel.
    """

    tenant = models.ForeignKey(
        "tenancy.Tenant",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="roles",
        help_text="Null for platform-seeded default roles.",
    )
    slug = models.SlugField(max_length=60)
    name = models.CharField(max_length=100)
    description = models.CharField(max_length=255, blank=True)
    is_default = models.BooleanField(default=False, help_text="Platform-seeded, not deletable.")
    is_restricted_principal = models.BooleanField(
        default=False,
        help_text="Student/guardian role: can never hold staff permission keys.",
    )
    is_platform = models.BooleanField(
        default=False,
        db_default=False,
        help_text="Platform role: holds platform-scope keys, held by platform users only.",
    )
    permissions = models.ManyToManyField(Permission, through="RolePermission", related_name="roles")

    objects = AllTenantsManager()

    class Meta:
        db_table = "roles"
        constraints = [
            # NULLS NOT DISTINCT: shared default roles (no tenant) are unique by slug too.
            models.UniqueConstraint(
                fields=["tenant", "slug"],
                name="roles_unique_slug_per_tenant",
                condition=models.Q(deleted_at__isnull=True),
                nulls_distinct=False,
            ),
            # A platform role belongs to no school.
            models.CheckConstraint(
                condition=models.Q(is_platform=False) | models.Q(tenant__isnull=True),
                name="roles_platform_has_no_tenant",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.slug}{'' if self.tenant_id else ' (default)'}"


class RolePermission(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    role = models.ForeignKey(Role, on_delete=models.CASCADE, related_name="role_permissions")
    permission = models.ForeignKey(Permission, on_delete=models.CASCADE)
    granted_at = models.DateTimeField(auto_now_add=True)

    objects = models.Manager()

    class Meta:
        db_table = "role_permissions"
        constraints = [
            models.UniqueConstraint(fields=["role", "permission"], name="role_permission_unique"),
        ]

    def __str__(self) -> str:
        return f"{self.role_id} -> {self.permission_id}"


class UserRole(TimestampedModel):
    """Assignment of a role to a user, optionally narrowed by a record scope.

    ``role.is_platform`` must equal ``user.is_platform``. A database trigger enforces it
    (rbac migration 0003), so a bulk insert cannot slip a tenant user a platform role.
    """

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="user_roles")
    role = models.ForeignKey(Role, on_delete=models.PROTECT, related_name="user_roles")
    tenant = models.ForeignKey(
        "tenancy.Tenant", on_delete=models.CASCADE, null=True, blank=True, related_name="+"
    )
    scope = models.CharField(max_length=20, choices=RecordScope.choices, default=RecordScope.ALL)
    scope_ref = models.UUIDField(null=True, blank=True, help_text="Campus id when scope='campus'.")

    objects = AllTenantsManager()

    class Meta:
        db_table = "user_roles"
        constraints = [
            models.UniqueConstraint(
                fields=["user", "role", "scope", "scope_ref"],
                name="user_role_unique_assignment",
            ),
        ]
        indexes = [models.Index(fields=["user", "tenant"])]


class MfaRecoveryCode(models.Model):
    """A single-use fallback for a lost authenticator, issued ten at a time at enrolment.

    Only the SHA-256 of the code is stored: each code carries 80 random bits, so a fast hash
    is enough, as for invitation tokens. ``used_at`` is set by a conditional update, so two
    concurrent sign-ins cannot both spend one code. Not tenant-owned: a platform user has no
    tenant, and ``users`` itself carries no RLS policy.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="mfa_recovery_codes")
    code_hash = models.CharField(max_length=64)
    used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    objects = models.Manager()

    class Meta:
        db_table = "mfa_recovery_codes"
        constraints = [
            models.UniqueConstraint(
                fields=["user", "code_hash"], name="mfa_recovery_codes_unique_per_user"
            ),
        ]

    def __str__(self) -> str:
        return f"recovery code for {self.user_id}"


class InvitationKind(models.TextChoices):
    """Who an account invitation is for; each kind has its own eligibility hook."""

    STAFF = "staff", "Staff"
    GUARDIAN = "guardian", "Guardian"
    STUDENT = "student", "Student"
    # A school's first owner, invited by the platform console's `:provision`.
    OWNER = "owner", "Owner"


class InvitationStatus(models.TextChoices):
    PENDING = "pending", "Pending"
    ACCEPTED = "accepted", "Accepted"
    REVOKED = "revoked", "Revoked"
    EXPIRED = "expired", "Expired"
    SEND_FAILED = "send_failed", "Send failed"


class Invitation(TenantOwnedModel):
    """A single-use link that lets an invited person set a password and activate (ADR-0033).

    Only the SHA-256 of the token is stored. The raw token is created inside the send
    task, emailed, and never persisted or passed through the broker. ``token_hash`` is
    blank until the first send, and blank again once a send has finally failed.
    """

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="invitations")
    kind = models.CharField(max_length=20, choices=InvitationKind.choices)
    # Blank until the first send; unique among the non-blank ones (the constraint below).
    token_hash = models.CharField(max_length=64, blank=True, default="")
    expires_at = models.DateTimeField()
    sent_at = models.DateTimeField(null=True, blank=True)
    accepted_at = models.DateTimeField(null=True, blank=True)
    revoked_at = models.DateTimeField(null=True, blank=True)
    send_failed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "invitations"
        constraints = [
            models.UniqueConstraint(
                fields=["token_hash"],
                name="invitations_unique_token_hash",
                condition=~models.Q(token_hash=""),
            ),
        ]
        indexes = [models.Index(fields=["tenant", "user"])]

    def __str__(self) -> str:
        return f"{self.kind} invitation for {self.user_id}"

    @property
    def status(self) -> str:
        if self.accepted_at is not None:
            return InvitationStatus.ACCEPTED
        if self.revoked_at is not None:
            return InvitationStatus.REVOKED
        if self.send_failed_at is not None:
            return InvitationStatus.SEND_FAILED
        if self.expires_at <= timezone.now():
            return InvitationStatus.EXPIRED
        return InvitationStatus.PENDING
