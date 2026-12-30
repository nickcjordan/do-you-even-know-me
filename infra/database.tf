# One table for games and open connections. The key layout is described at the top of
# packages/server/src/dynamo-store.ts.

resource "aws_dynamodb_table" "games" {
  name         = "${local.name}-games"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "pk"
  range_key    = "sk"

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }

  # The ceiling on what the table can cost. Paying per request has no limit of its own: the
  # table takes whatever it is sent and bills for it. These are the most read and write units
  # it will do in a second, and past them DynamoDB refuses the request (the Lambda's call fails
  # and the phone is told to try again). The busiest minute on record, 2026-12-23, averaged 14
  # reads and 12 writes a second, so a real evening is nowhere near either number.
  on_demand_throughput {
    max_read_request_units  = 400
    max_write_request_units = 200
  }

  # Games go 30 days after their last change, connections after 1 day.
  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  # A lost game is a game people start again, so there is nothing here worth paying to recover.
  point_in_time_recovery {
    enabled = false
  }
}
