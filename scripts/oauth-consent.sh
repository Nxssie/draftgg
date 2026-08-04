#!/usr/bin/env bash
# Generate Google Drive OAuth consent URL and exchange the code for a refresh token.
# Run interactively: ./scripts/oauth-consent.sh <client_id> <client_secret>
set -euo pipefail

CLIENT_ID="${1:?Usage: $0 <client_id> <client_secret>}"
CLIENT_SECRET="${2:?Usage: $0 <client_id> <client_secret>}"
REDIRECT_URI="http://localhost"
SCOPE="https://www.googleapis.com/auth/drive"

# 1. Generate consent URL
AUTH_URL="https://accounts.google.com/o/oauth2/v2/auth?client_id=${CLIENT_ID}&redirect_uri=${REDIRECT_URI}&response_type=code&scope=${SCOPE}&access_type=offline&prompt=consent"
echo ""
echo "Open this URL in your browser:"
echo "$AUTH_URL"
echo ""

# 2. Wait for authorization code
read -rp "Paste the authorization code from the redirect URL: " AUTH_CODE

# 3. Exchange for refresh token
TOKEN_RESPONSE=$(curl -s -X POST https://oauth2.googleapis.com/token \
  -d "client_id=${CLIENT_ID}" \
  -d "client_secret=${CLIENT_SECRET}" \
  -d "code=${AUTH_CODE}" \
  -d "redirect_uri=${REDIRECT_URI}" \
  -d "grant_type=authorization_code")

REFRESH_TOKEN=$(echo "$TOKEN_RESPONSE" | python3 -c "import sys,json; print(json.load(sys.stdin)['refresh_token'])" 2>/dev/null)

if [ -z "$REFRESH_TOKEN" ]; then
  echo "ERROR: Failed to get refresh token. Response:"
  echo "$TOKEN_RESPONSE"
  exit 1
fi

echo ""
echo "Refresh token obtained successfully."
echo ""
echo "Add these to your .env file:"
echo "GOOGLE_OAUTH_CLIENT_ID=${CLIENT_ID}"
echo "GOOGLE_OAUTH_CLIENT_SECRET=${CLIENT_SECRET}"
echo "GOOGLE_OAUTH_REFRESH_TOKEN=${REFRESH_TOKEN}"
