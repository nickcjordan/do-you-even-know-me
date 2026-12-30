# An email when the backend breaks. Nobody watches the logs, so without this a game that stops
# working is only found out when the family says so.
#
# Three things are watched on the one Lambda:
#   - calls that failed outright (an uncaught error, a timeout, out of memory),
#   - failures the code caught and logged (handler.ts `report`, written with console.error),
#   - calls AWS turned away because too many were running at once.
#
# And one on the WebSocket API in front of it:
#   - requests it refused, in numbers no evening of play gets to.
#
# AWS sends one email when an alarm starts and none while it stays on. The address has to say
# yes once: AWS emails it a "confirm subscription" link when this is first applied, and sends
# nothing until that link is clicked.
#
# The same topic carries a player's "Something broke?" report: the Lambda publishes to it
# (api.tf gives it the ARN and sns:Publish on this topic only), so a report and an alarm reach
# the same inbox.

resource "aws_sns_topic" "alerts" {
  name = "${local.name}-alerts"
}

resource "aws_sns_topic_subscription" "alerts_email" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.budget_alert_email
}

locals {
  # Five minutes at a time, and one bad period is enough: at family scale any error is news.
  alarm_period_seconds = 300
}

resource "aws_cloudwatch_metric_alarm" "lambda_errors" {
  alarm_name        = "${local.name}-backend-failed-calls"
  alarm_description = "A call to the ${aws_lambda_function.realtime.function_name} Lambda failed outright: an uncaught error, a timeout, or out of memory. Its log group is ${aws_cloudwatch_log_group.realtime.name}."

  namespace   = "AWS/Lambda"
  metric_name = "Errors"
  dimensions = {
    FunctionName = aws_lambda_function.realtime.function_name
  }

  statistic           = "Sum"
  period              = local.alarm_period_seconds
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  # No calls at all is the normal state between games, not a fault.
  treat_missing_data = "notBreaching"

  alarm_actions = [aws_sns_topic.alerts.arn]
}

resource "aws_cloudwatch_metric_alarm" "lambda_throttles" {
  alarm_name        = "${local.name}-backend-turned-away"
  alarm_description = "AWS turned away calls to the ${aws_lambda_function.realtime.function_name} Lambda because too many were running at once. Phones would have missed updates."

  namespace   = "AWS/Lambda"
  metric_name = "Throttles"
  dimensions = {
    FunctionName = aws_lambda_function.realtime.function_name
  }

  statistic           = "Sum"
  period              = local.alarm_period_seconds
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  treat_missing_data  = "notBreaching"

  alarm_actions = [aws_sns_topic.alerts.arn]
}

locals {
  # How many refused requests in five minutes is too many. Five minutes of play have had 26 at
  # the most (2026-12-23): a send to a phone that has gone, or one the message cap held back
  # for a moment. Two things go well past that. Somebody trying passwords at the connect limit
  # (connects_per_second) is 600 in five minutes at the least. And messages arriving faster
  # than the cap lets through: the flood the cap was measured with on 2026-12-22 had over a
  # thousand refused in five minutes.
  api_refused_alarm_threshold = 200
}

# Every request the API refused. AWS keeps two counts: ClientError is a 4xx that API Gateway
# answers itself, before the Lambda is called (anything over a rate limit), and
# IntegrationError is a 4xx or 5xx that the Lambda answers with (a wrong or missing password
# is its 403 on $connect). The alarm watches the two added together, so it doesn't matter
# which of them a refusal is counted in.
resource "aws_cloudwatch_metric_alarm" "api_refused" {
  alarm_name        = "${local.name}-api-refused-requests"
  alarm_description = "The ${aws_apigatewayv2_api.realtime.name} WebSocket API refused more than ${local.api_refused_alarm_threshold} requests in five minutes. Either somebody is trying passwords or flooding it, or play is so busy that the message cap is refusing updates to phones. The API's ClientError, ConnectCount and MessageCount metrics say which."

  comparison_operator = "GreaterThanThreshold"
  threshold           = local.api_refused_alarm_threshold
  evaluation_periods  = 1
  # No requests at all is the normal state between games, not a fault.
  treat_missing_data = "notBreaching"

  metric_query {
    id          = "refused"
    expression  = "FILL(client, 0) + FILL(integration, 0)"
    label       = "Requests refused"
    return_data = true
  }

  metric_query {
    id = "client"

    metric {
      namespace   = "AWS/ApiGateway"
      metric_name = "ClientError"
      dimensions = {
        ApiId = aws_apigatewayv2_api.realtime.id
      }
      period = local.alarm_period_seconds
      stat   = "Sum"
    }
  }

  metric_query {
    id = "integration"

    metric {
      namespace   = "AWS/ApiGateway"
      metric_name = "IntegrationError"
      dimensions = {
        ApiId = aws_apigatewayv2_api.realtime.id
      }
      period = local.alarm_period_seconds
      stat   = "Sum"
    }
  }

  alarm_actions = [aws_sns_topic.alerts.arn]
}

# The Lambda writes JSON log lines (logging_config in api.tf), and console.error gives a line
# the level ERROR. This counts those lines so an alarm can watch the count.
resource "aws_cloudwatch_log_metric_filter" "logged_errors" {
  name           = "${local.name}-logged-errors"
  log_group_name = aws_cloudwatch_log_group.realtime.name
  pattern        = "{ $.level = \"ERROR\" }"

  metric_transformation {
    namespace = "DoYouEvenKnowMe"
    name      = "LoggedErrors"
    value     = "1"
    unit      = "Count"
  }
}

resource "aws_cloudwatch_metric_alarm" "logged_errors" {
  alarm_name        = "${local.name}-backend-logged-errors"
  alarm_description = "The game's backend logged an error it caught: a message it could not handle, or an update it could not send to a phone. Search ${aws_cloudwatch_log_group.realtime.name} for level ERROR."

  namespace   = aws_cloudwatch_log_metric_filter.logged_errors.metric_transformation[0].namespace
  metric_name = aws_cloudwatch_log_metric_filter.logged_errors.metric_transformation[0].name

  statistic           = "Sum"
  period              = local.alarm_period_seconds
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  # The filter writes nothing when no line matches, so no data means no errors.
  treat_missing_data = "notBreaching"

  alarm_actions = [aws_sns_topic.alerts.arn]
}
