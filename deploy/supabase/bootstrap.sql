\set ON_ERROR_STOP on
\getenv migrator_password TOURIST_MIGRATOR_PASSWORD
\getenv member_password MEMBER_APP_PASSWORD
\getenv lodging_password LODGING_APP_PASSWORD
\getenv transport_password TRANSPORT_APP_PASSWORD
\getenv booking_password BOOKING_APP_PASSWORD
\getenv support_password SUPPORT_APP_PASSWORD

BEGIN;

CREATE ROLE tourist_migrator LOGIN PASSWORD :'migrator_password';
CREATE ROLE member_app LOGIN PASSWORD :'member_password';
CREATE ROLE lodging_app LOGIN PASSWORD :'lodging_password';
CREATE ROLE transport_app LOGIN PASSWORD :'transport_password';
CREATE ROLE booking_app LOGIN PASSWORD :'booking_password';
CREATE ROLE support_app LOGIN PASSWORD :'support_password';

GRANT member_app, lodging_app, transport_app TO booking_app WITH INHERIT TRUE, SET FALSE;
GRANT tourist_migrator TO CURRENT_USER WITH SET TRUE;

CREATE SCHEMA member AUTHORIZATION tourist_migrator;
CREATE SCHEMA lodging AUTHORIZATION tourist_migrator;
CREATE SCHEMA transport AUTHORIZATION tourist_migrator;
CREATE SCHEMA support AUTHORIZATION tourist_migrator;

GRANT USAGE ON SCHEMA extensions TO tourist_migrator, support_app;
ALTER ROLE support_app SET search_path TO support, extensions;

DO $$
BEGIN
    IF NOT has_schema_privilege('tourist_migrator', 'extensions', 'USAGE')
       OR NOT has_schema_privilege('support_app', 'extensions', 'USAGE') THEN
        RAISE EXCEPTION 'Grant both Tourist roles access to the pgvector extensions schema before bootstrapping';
    END IF;
END $$;

SET LOCAL ROLE tourist_migrator;

GRANT USAGE ON SCHEMA member TO member_app;
GRANT USAGE ON SCHEMA lodging TO lodging_app;
GRANT USAGE ON SCHEMA transport TO transport_app;
GRANT USAGE ON SCHEMA support TO support_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA member
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO member_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA member
    GRANT USAGE, SELECT ON SEQUENCES TO member_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA lodging
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO lodging_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA lodging
    GRANT USAGE, SELECT ON SEQUENCES TO lodging_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA transport
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO transport_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA transport
    GRANT USAGE, SELECT ON SEQUENCES TO transport_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA support
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO support_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA support
    GRANT USAGE, SELECT ON SEQUENCES TO support_app;

RESET ROLE;
REVOKE tourist_migrator FROM CURRENT_USER;

COMMIT;
