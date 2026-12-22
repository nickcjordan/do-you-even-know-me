output "site_url" {
  description = "Where the game is played."
  value       = "https://${var.domain_name}"
}

output "websocket_url" {
  description = "The wss:// URL the web app connects to. Build the web app with VITE_WS_URL set to this."
  value       = aws_apigatewayv2_stage.production.invoke_url
}

output "bucket_name" {
  description = "The S3 bucket the built web app is synced to."
  value       = aws_s3_bucket.site.bucket
}

output "cloudfront_distribution_id" {
  description = "The distribution to invalidate after a sync."
  value       = aws_cloudfront_distribution.site.id
}
