variable "aws_region" {
  description = "AWS region for everything except the certificate lookup, which is always us-east-1."
  type        = string
  default     = "us-east-1"
}

variable "domain_name" {
  description = "Where the web app is served."
  type        = string
  default     = "knowme.xalians.com"
}

variable "zone_name" {
  description = "The existing Route 53 hosted zone the site's record goes in. The existing ACM certificate is looked up by this name too (it is a wildcard that covers the zone's subdomains)."
  type        = string
  default     = "xalians.com"
}

variable "messages_per_second" {
  description = "About how many WebSocket messages a second the API lets through, across every game, counting the updates it sends to phones as well as the taps they send it. Twice this is allowed in a short burst."
  type        = number
  default     = 30
}

variable "site_password" {
  description = "The one password everyone shares to get into a game. Left empty, anyone with the address can play. Set it in infra/terraform.tfvars, which git ignores (see terraform.tfvars.example). Capitals and extra spaces don't count when people type it."
  type        = string
  default     = ""
  sensitive   = true

  validation {
    condition     = trimspace(var.site_password) == "" || length(trimspace(var.site_password)) >= 6
    error_message = "site_password must be at least 6 characters, or empty for no password."
  }
}

variable "monthly_budget_usd" {
  description = "What this project may cost in a month before AWS emails budget_alert_email."
  type        = number
  default     = 5
}

variable "budget_alert_email" {
  description = "Who AWS emails: when the month's cost passes monthly_budget_usd (budget.tf), and when the backend fails (alarms.tf). It has no default on purpose: set it in infra/terraform.tfvars, which git ignores."
  type        = string

  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.budget_alert_email))
    error_message = "budget_alert_email must be an email address."
  }
}
