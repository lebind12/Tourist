\getenv migrator_password TOURIST_MIGRATOR_PASSWORD
\getenv member_password MEMBER_APP_PASSWORD
\getenv lodging_password LODGING_APP_PASSWORD
\getenv transport_password TRANSPORT_APP_PASSWORD
\getenv support_password SUPPORT_APP_PASSWORD

BEGIN;

CREATE ROLE tourist_migrator LOGIN PASSWORD :'migrator_password';
CREATE ROLE member_app LOGIN PASSWORD :'member_password';
CREATE ROLE lodging_app LOGIN PASSWORD :'lodging_password';
CREATE ROLE transport_app LOGIN PASSWORD :'transport_password';
CREATE ROLE support_app LOGIN PASSWORD :'support_password';

CREATE SCHEMA member AUTHORIZATION tourist_migrator;
CREATE SCHEMA lodging AUTHORIZATION tourist_migrator;
CREATE SCHEMA transport AUTHORIZATION tourist_migrator;
CREATE SCHEMA support AUTHORIZATION tourist_migrator;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE EXTENSION IF NOT EXISTS vector;

GRANT USAGE ON SCHEMA member TO member_app;
ALTER DEFAULT PRIVILEGES FOR ROLE tourist_migrator IN SCHEMA member
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO member_app;
ALTER DEFAULT PRIVILEGES FOR ROLE tourist_migrator IN SCHEMA member
    GRANT USAGE, SELECT ON SEQUENCES TO member_app;

GRANT USAGE ON SCHEMA lodging TO lodging_app;
ALTER DEFAULT PRIVILEGES FOR ROLE tourist_migrator IN SCHEMA lodging
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO lodging_app;
ALTER DEFAULT PRIVILEGES FOR ROLE tourist_migrator IN SCHEMA lodging
    GRANT USAGE, SELECT ON SEQUENCES TO lodging_app;

GRANT USAGE ON SCHEMA transport TO transport_app;
ALTER DEFAULT PRIVILEGES FOR ROLE tourist_migrator IN SCHEMA transport
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO transport_app;
ALTER DEFAULT PRIVILEGES FOR ROLE tourist_migrator IN SCHEMA transport
    GRANT USAGE, SELECT ON SEQUENCES TO transport_app;

GRANT USAGE ON SCHEMA support TO support_app;
ALTER DEFAULT PRIVILEGES FOR ROLE tourist_migrator IN SCHEMA support
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO support_app;
ALTER DEFAULT PRIVILEGES FOR ROLE tourist_migrator IN SCHEMA support
    GRANT USAGE, SELECT ON SEQUENCES TO support_app;

COMMIT;
