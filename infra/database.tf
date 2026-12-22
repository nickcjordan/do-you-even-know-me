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
