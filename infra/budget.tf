# A spending alert for this project alone. The site is public, so the realistic way for it to
# cost real money is someone hammering the WebSocket on purpose. The throttle in api.tf caps how
# fast that can run up a bill, and this says so by email.
#
# AWS counts cost a few times a day, so the email can trail the spending by up to a day.

# The budget finds this project's costs by the Project tag every resource here carries (see
# default_tags in main.tf). Billing only sorts costs by a tag once the tag key is switched on,
# and the switch is for the whole account: Xalians uses the same key with its own value, and
# taking this resource away switches the key off for both.
resource "aws_ce_cost_allocation_tag" "project" {
  tag_key = "Project"
  status  = "Active"
}

resource "aws_budgets_budget" "monthly" {
  name         = "${local.name}-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  # Budgets write a tag filter as user:<key>$<value>. format() keeps that dollar sign from being
  # read as the start of an interpolation.
  cost_filter {
    name   = "TagKeyValue"
    values = [format("user:Project$%s", local.project_tag)]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.budget_alert_email]
  }

  depends_on = [aws_ce_cost_allocation_tag.project]
}
