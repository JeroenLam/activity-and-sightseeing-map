"""drop the offline sync tables and sync_version columns

The offline sync feature was removed (#26): the app is online-only and
nothing reads or writes the change feed (``sync_events``), the conflict log
(``sync_conflicts``) or the per-row ``sync_version`` counters any more. This
drops them. Every step checks the current schema first, so the migration is
safe on databases where :func:`app.database.ensure_schema_compatibility`
already removed some of it at startup.

``users.sync_version`` was only ever added by ``ensure_schema_compatibility``
(never by a migration), so it may or may not exist.

Dropping columns relies on ``ALTER TABLE ... DROP COLUMN`` (SQLite 3.35+).
The downgrade restores empty tables and columns defaulting to 1; the
dropped sync history cannot be restored.

Revision ID: 20261209_01
Revises: 20261120_01
Create Date: 2026-12-09
"""

import sqlalchemy as sa

from alembic import op

revision = "20261209_01"
down_revision = "20261120_01"
branch_labels = None
depends_on = None

SYNC_VERSION_TABLES = ("users", "locations", "location_types")


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    tables = set(inspector.get_table_names())

    # Dropping a table drops its indexes with it.
    for table in ("sync_events", "sync_conflicts"):
        if table in tables:
            op.drop_table(table)

    for table in SYNC_VERSION_TABLES:
        if table not in tables:
            continue
        columns = {col["name"] for col in inspector.get_columns(table)}
        if "sync_version" in columns:
            op.drop_column(table, "sync_version")


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    for table in SYNC_VERSION_TABLES:
        if table not in tables:
            continue
        columns = {col["name"] for col in inspector.get_columns(table)}
        if "sync_version" not in columns:
            op.add_column(
                table,
                sa.Column(
                    "sync_version", sa.Integer(), nullable=False, server_default="1"
                ),
            )

    # Same definitions as in 20260711_01.
    if "sync_events" not in tables:
        op.create_table(
            "sync_events",
            sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
            sa.Column("user_id", sa.String(length=36), nullable=False),
            sa.Column("entity_type", sa.String(length=40), nullable=False),
            sa.Column("entity_id", sa.String(length=36), nullable=False),
            sa.Column("operation", sa.String(length=20), nullable=False),
            sa.Column("entity_version", sa.Integer(), nullable=False),
            sa.Column("changed_fields", sa.JSON(), nullable=True),
            sa.Column("payload", sa.JSON(), nullable=True),
            sa.Column(
                "created_at",
                sa.DateTime(),
                nullable=False,
                server_default=sa.text("CURRENT_TIMESTAMP"),
            ),
        )
        op.create_index("ix_sync_events_user_id", "sync_events", ["user_id"])
        op.create_index("ix_sync_events_entity_type", "sync_events", ["entity_type"])
        op.create_index("ix_sync_events_entity_id", "sync_events", ["entity_id"])

    if "sync_conflicts" not in tables:
        op.create_table(
            "sync_conflicts",
            sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
            sa.Column("user_id", sa.String(length=36), nullable=False),
            sa.Column("entity_type", sa.String(length=40), nullable=False),
            sa.Column("entity_id", sa.String(length=36), nullable=False),
            sa.Column("operation", sa.String(length=20), nullable=False),
            sa.Column("base_sync_version", sa.Integer(), nullable=True),
            sa.Column("client_version", sa.Integer(), nullable=True),
            sa.Column("server_version", sa.Integer(), nullable=False),
            sa.Column("client_payload", sa.JSON(), nullable=True),
            sa.Column("server_payload", sa.JSON(), nullable=True),
            sa.Column("status", sa.String(length=20), nullable=False),
            sa.Column("resolution_payload", sa.JSON(), nullable=True),
            sa.Column("resolution_mode", sa.String(length=20), nullable=True),
            sa.Column(
                "created_at",
                sa.DateTime(),
                nullable=False,
                server_default=sa.text("CURRENT_TIMESTAMP"),
            ),
            sa.Column("resolved_at", sa.DateTime(), nullable=True),
        )
        op.create_index("ix_sync_conflicts_user_id", "sync_conflicts", ["user_id"])
