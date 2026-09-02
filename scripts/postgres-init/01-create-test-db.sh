#!/bin/bash
# Creates the test database beside the dev one. Runs once, on first volume init.
set -euo pipefail
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-SQL
    SELECT 'CREATE DATABASE tajwal_test'
    WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'tajwal_test')\gexec
SQL
