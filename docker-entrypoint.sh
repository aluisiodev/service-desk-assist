#!/bin/sh
# Without a key in .env, each installation gets its own, kept in the volume. Only the two processes
# inside this container use it.
set -e
if [ -z "$SERVICE_DESK_API_KEY" ]; then
  key_file=/data/service-desk.key
  [ -s "$key_file" ] || (umask 077 && node -e "process.stdout.write(require('node:crypto').randomBytes(24).toString('hex'))" > "$key_file")
  SERVICE_DESK_API_KEY=$(cat "$key_file")
  export SERVICE_DESK_API_KEY
fi
exec "$@"
