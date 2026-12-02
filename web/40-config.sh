#!/bin/sh
# Writes runtime config from env vars so one image works in any environment.
cat > /usr/share/nginx/html/config.js <<JS
window.APP_CONFIG = { SUPABASE_URL: "${SUPABASE_URL}", SUPABASE_ANON_KEY: "${SUPABASE_ANON_KEY}" };
JS
