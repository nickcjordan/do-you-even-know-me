terraform {
  required_version = ">= 1.10"

  # The same state bucket as Xalians, under this project's own key.
  backend "s3" {
    bucket       = "xalians-terraform-state-174497891311"
    key          = "do-you-even-know-me/terraform.tfstate"
    region       = "us-east-1"
    encrypt      = true
    use_lockfile = true
  }

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.2"
    }
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project = local.project_tag
    }
  }
}

# CloudFront only takes certificates from us-east-1, whatever region the rest is in.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"

  default_tags {
    tags = {
      Project = local.project_tag
    }
  }
}

data "aws_caller_identity" "current" {}

locals {
  # Prefix for everything this project makes.
  name = "dykm"

  # The Project tag on everything here. The budget in budget.tf finds this project's costs by it.
  project_tag = "DoYouEvenKnowMe"

  # The WebSocket API's one stage. It is the path on the wss:// URL.
  stage = "production"
}
