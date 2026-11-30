#!/usr/bin/env bash

runtime_dir() {
    printf '%s\n' "${TOURIST_RUNTIME_DIR:-$HOME/.local/share/tourist/release-cloud-rollout}"
}

runtime_env() {
    local file=$1 key value allowed mode
    shift
    if [[ ! -f $file || ! -r $file ]]; then
        printf 'Runtime credentials are required in %s.\n' "$file" >&2
        return 1
    fi
    mode=$(stat -f '%Lp' "$file" 2>/dev/null) || mode=$(stat -c '%a' "$file") || return
    if [[ $mode != 600 ]]; then
        printf 'Runtime credential file must have permissions 600: %s\n' "$file" >&2
        return 1
    fi
    for allowed in "$@"; do unset "$allowed"; done
    while IFS='=' read -r key value || [[ -n $key ]]; do
        for allowed in "$@"; do
            if [[ $key == "$allowed" ]]; then
                export "$key=$value"
                break
            fi
        done
    done < "$file"
    for allowed in "$@"; do
        if [[ -z ${!allowed:-} ]]; then
            printf '%s is required in %s.\n' "$allowed" "$file" >&2
            return 1
        fi
    done
}

configure_booking_database() {
    local directory
    directory=$(runtime_dir)
    runtime_env "$directory/booking-db.env" SPRING_DATASOURCE_URL SPRING_DATASOURCE_USERNAME BOOKING_APP_PASSWORD
    if [[ ! $SPRING_DATASOURCE_URL =~ ^jdbc:postgresql://[a-z0-9-]+\.pooler\.supabase\.com:5432/postgres\?sslmode=verify-full\&sslrootcert=[^\&]+$ ||
          ! $SPRING_DATASOURCE_USERNAME =~ ^booking_app\.[a-z0-9]+$ || ! -r $directory/supabase-ca.crt ]]; then
        printf 'Booking requires the Supabase session pooler, booking_app role and a local CA.\n' >&2
        return 1
    fi
    export SPRING_DATASOURCE_URL="${SPRING_DATASOURCE_URL%sslrootcert=*}sslrootcert=$directory/supabase-ca.crt"
    unset TOURIST_MIGRATION_URL TOURIST_MIGRATION_USERNAME TOURIST_MIGRATOR_PASSWORD
}
