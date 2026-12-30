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

variable "connects_per_second" {
  description = "About how many new WebSocket connections a second the API accepts, across every game. Opening a connection is where the password is checked, so this is also how fast anyone can try passwords. A table joining takes a few seconds, not a few hundred a second."
  type        = number
  default     = 2

  validation {
    condition     = var.connects_per_second > 0
    error_message = "connects_per_second must be more than 0, or nobody could connect."
  }
}

variable "connect_burst" {
  description = "How many new connections the API accepts at the same moment before connects_per_second applies. It has to cover a table opening the game together: a phone turned away twice in a row shows the password screen again."
  type        = number
  default     = 10

  validation {
    condition     = var.connect_burst >= 1 && floor(var.connect_burst) == var.connect_burst
    error_message = "connect_burst must be a whole number, 1 or more."
  }
}

variable "site_password" {
  description = "The one password everyone shares to get into a game. It has no default on purpose: the server lets anyone in when it is given an empty password, so a plan without this line has to stop, not quietly take the password off the site. Set it in infra/terraform.tfvars, which git ignores (see terraform.tfvars.example). Capitals and extra spaces don't count when people type it."
  type        = string
  sensitive   = true

  validation {
    condition     = length(trimspace(var.site_password)) >= 6
    error_message = "site_password must be at least 6 characters, not counting spaces at the ends. The site is not deployed without a password."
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
