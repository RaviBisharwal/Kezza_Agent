-- A limited PostgreSQL login for the running API.
--
-- The API then reads and writes rows but cannot change or drop tables, empty them
-- with TRUNCATE, rewrite the audit log, edit the migration record, create
-- databases or manage roles. Migrations keep using the owner (kezza_user) through
-- MIGRATION_DATABASE_URL.
--
-- Run once as a PostgreSQL superuser, inside one transaction:
--
--   psql -d kezza_db --single-transaction -v ON_ERROR_STOP=1 \
--        -v app_role=kezza_app -v owner_role=kezza_user \
--        -v app_password="<a long random password>" \
--        -f backend/scripts/least_privilege.sql
--
-- Then, in backend/.env:
--   DB_USER=kezza_app and DB_PASSWORD=<that password>     (the API)
--   MIGRATION_DATABASE_URL=postgresql+psycopg://kezza_user:<owner password>@127.0.0.1:5432/kezza_db
-- and restart the API.

CREATE ROLE :"app_role" LOGIN PASSWORD :'app_password'
    NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 50;

-- Only named roles may connect to this database.
REVOKE ALL ON DATABASE :"DBNAME" FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE :"DBNAME" TO :"owner_role";
GRANT CONNECT ON DATABASE :"DBNAME" TO :"app_role";

-- Data access only: no CREATE in the schema, no TRUNCATE, no ownership.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO :"app_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"app_role";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO :"app_role";

-- The audit log is append-only for the API, and the migration record is read-only.
REVOKE UPDATE, DELETE ON domain_audit_events FROM :"app_role";
REVOKE INSERT, UPDATE, DELETE ON alembic_version FROM :"app_role";

-- Tables that future migrations create get the same data-only access.
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"app_role";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO :"app_role";
