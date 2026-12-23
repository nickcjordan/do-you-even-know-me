#!/usr/bin/env bash
# Builds the web app against the live WebSocket URL, syncs it to the site bucket, and
# invalidates CloudFront. Run it from any folder, after `terraform apply` has been run once.
#
# Needs: terraform (initialized in this folder), the AWS CLI (signed in), node, and npm.
set -euo pipefail

infra_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_dir="$(cd "$infra_dir/.." && pwd)"
dist_dir="$repo_dir/apps/web/dist"

tf_output() {
  (cd "$infra_dir" && terraform output -raw "$1")
}

ws_url="$(tf_output websocket_url)"
bucket="$(tf_output bucket_name)"
distribution="$(tf_output cloudfront_distribution_id)"
site_url="$(tf_output site_url)"
# "true" when the site has a password, so the page asks for it before it connects.
password_required="$(tf_output password_required)"

echo "==> Building the web app (VITE_WS_URL=$ws_url, VITE_PASSWORD_REQUIRED=$password_required, VITE_SITE_URL=$site_url)"
# VITE_SITE_URL goes into index.html, as the address of the picture shown under an invite link.
(cd "$repo_dir" && VITE_WS_URL="$ws_url" VITE_PASSWORD_REQUIRED="$password_required" VITE_SITE_URL="$site_url" npm run build -w @dykm/web)

if [ ! -f "$dist_dir/index.html" ]; then
  echo "The build left no $dist_dir/index.html, so there is nothing to publish." >&2
  exit 1
fi

echo "==> Syncing to s3://$bucket"
# Hashed files first, so the new index.html never points at something that isn't there yet.
# Their names change whenever their contents do, so a browser can keep them for a year.
if [ -d "$dist_dir/assets" ]; then
  aws s3 sync "$dist_dir/assets" "s3://$bucket/assets" --delete \
    --cache-control "public, max-age=31536000, immutable"
fi
# Everything else keeps its name between builds (index.html above all), so a browser checks
# with the server each time.
aws s3 sync "$dist_dir" "s3://$bucket" --delete --exclude "assets/*" \
  --cache-control "no-cache"

echo "==> Invalidating CloudFront distribution $distribution"
# Git Bash on Windows would rewrite "/*" into a Windows path without these two.
MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL="*" \
  aws cloudfront create-invalidation --distribution-id "$distribution" --paths "/*" \
  --query "Invalidation.Id" --output text

echo "==> Done. $site_url"
