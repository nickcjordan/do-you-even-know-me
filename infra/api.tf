# Realtime: an API Gateway WebSocket API in front of one Lambda.
# A device opens wss://.../production?code=ABCD and sends JSON messages with an `action` field.

# ---------------------------------------------------------------------------
# Lambda
# ---------------------------------------------------------------------------

# Built by `npm run build -w @dykm/server` before terraform runs.
data "archive_file" "realtime" {
  type        = "zip"
  source_dir  = "${path.module}/../packages/server/dist/lambda"
  output_path = "${path.module}/lambda.zip"
}

resource "aws_cloudwatch_log_group" "realtime" {
  name              = "/aws/lambda/${local.name}-realtime"
  retention_in_days = 14
}

data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "realtime" {
  name               = "${local.name}-realtime-lambda"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

# Only what the function does: write its own logs, read and write its one table, send
# messages to devices connected to this API, and publish a player's "Something broke?" report
# to the one alerts topic.
data "aws_iam_policy_document" "realtime" {
  statement {
    sid       = "WriteOwnLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.realtime.arn}:*"]
  }

  statement {
    sid = "GamesTable"
    actions = [
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:UpdateItem",
      "dynamodb:DeleteItem",
      "dynamodb:Query",
    ]
    resources = [aws_dynamodb_table.games.arn]
  }

  statement {
    sid       = "SendToDevices"
    actions   = ["execute-api:ManageConnections"]
    resources = ["${aws_apigatewayv2_api.realtime.execution_arn}/${local.stage}/POST/@connections/*"]
  }

  statement {
    sid       = "SendProblemReports"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alerts.arn]
  }
}

resource "aws_iam_role_policy" "realtime" {
  name   = "${local.name}-realtime"
  role   = aws_iam_role.realtime.id
  policy = data.aws_iam_policy_document.realtime.json
}

resource "aws_lambda_function" "realtime" {
  function_name = "${local.name}-realtime"
  role          = aws_iam_role.realtime.arn

  runtime       = "nodejs22.x"
  architectures = ["arm64"]
  handler       = "index.handler"
  memory_size   = 256
  timeout       = 10

  # The ceiling on what the function can cost: never more than this many copies running at
  # once, whatever is sent at it. A call past it is turned away, which sets off the "turned
  # away" alarm in alarms.tf, and the phone is told its tap didn't go through. An evening of
  # play has run 2 to 8 at once. The most on record is 65, on 2026-12-22, the day the message
  # cap was measured with a flood. This is also taken out of what the account's other
  # functions share.
  reserved_concurrent_executions = 20

  filename         = data.archive_file.realtime.output_path
  source_code_hash = data.archive_file.realtime.output_base64sha256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.games.name
      # A phone that doesn't give this when it connects is refused before it can send anything.
      SITE_PASSWORD = var.site_password
      # Where a player's "Something broke?" report is published (alarms.tf): the same topic,
      # and so the same inbox, as the alarms.
      ALERTS_TOPIC_ARN = aws_sns_topic.alerts.arn
    }
  }

  # JSON so the system level can be set: at WARN, Lambda leaves out the START, END, and
  # REPORT lines it would otherwise write for every call. Those are most of what a flood of
  # refused connections would cost. The function's own lines are still written.
  logging_config {
    log_format            = "JSON"
    application_log_level = "INFO"
    system_log_level      = "WARN"
    log_group             = aws_cloudwatch_log_group.realtime.name
  }

  depends_on = [aws_iam_role_policy.realtime]
}

# ---------------------------------------------------------------------------
# WebSocket API
# ---------------------------------------------------------------------------

resource "aws_apigatewayv2_api" "realtime" {
  name                       = "${local.name}-realtime"
  description                = "Do You Even Know Me? realtime"
  protocol_type              = "WEBSOCKET"
  route_selection_expression = "$request.body.action"
}

resource "aws_apigatewayv2_integration" "realtime" {
  api_id             = aws_apigatewayv2_api.realtime.id
  integration_type   = "AWS_PROXY"
  integration_uri    = aws_lambda_function.realtime.invoke_arn
  integration_method = "POST"
}

# No route per action: every message falls through to $default, and the Lambda reads `action`.
resource "aws_apigatewayv2_route" "realtime" {
  for_each = toset(["$connect", "$disconnect", "$default"])

  api_id    = aws_apigatewayv2_api.realtime.id
  route_key = each.key
  target    = "integrations/${aws_apigatewayv2_integration.realtime.id}"
}

resource "aws_apigatewayv2_stage" "production" {
  api_id      = aws_apigatewayv2_api.realtime.id
  name        = local.stage
  auto_deploy = true

  # The ceiling on what the API can cost: across all games, nobody, playing or abusing it, gets
  # more than about this many messages a second through for long. It counts what the API sends
  # to phones as well as what they send it, so a tap at a table of 8 phones is 9 messages.
  # API Gateway holds a steady flood to it but lets a short burst past.
  default_route_settings {
    throttling_rate_limit  = var.messages_per_second
    throttling_burst_limit = var.messages_per_second * 2
  }

  # Opening a socket is where the password is checked, so it gets a much lower number of its
  # own: nobody can try passwords faster than this, however many machines they use. Messages
  # on a socket that is already open are not touched by it. The number is for every game
  # together, so while somebody is knocking this fast a phone may need a few tries to connect.
  route_settings {
    route_key              = "$connect"
    throttling_rate_limit  = var.connects_per_second
    throttling_burst_limit = var.connect_burst
  }

  # A route's own settings can only be saved once the route exists.
  depends_on = [aws_apigatewayv2_route.realtime]
}

resource "aws_lambda_permission" "realtime" {
  statement_id  = "AllowWebSocketApiInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.realtime.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.realtime.execution_arn}/*/*"
}
