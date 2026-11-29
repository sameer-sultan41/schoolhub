# modules/cdn under mocked providers (CI only: `terraform test`).

mock_provider "aws" {
  override_during = plan
}

mock_provider "aws" {
  alias           = "us_east_1"
  override_during = plan
}

mock_provider "random" {
  override_during = plan
}

# The origin header secret, known at plan so the assertions can compare it.
override_resource {
  target          = random_password.origin_verify
  override_during = plan
  values = {
    result = "origin-secret-test"
  }
}

# The Route 53 records are keyed on the validation options, which must be known at plan.
override_resource {
  target          = aws_acm_certificate.this
  override_during = plan
  values = {
    arn = "arn:aws:acm:us-east-1:111111111111:certificate/cdn"
    domain_validation_options = [
      { domain_name = "schoolhub.example.org", resource_record_name = "_a.schoolhub.example.org.", resource_record_type = "CNAME", resource_record_value = "_v.acm-validations.aws." },
      { domain_name = "*.schoolhub.example.org", resource_record_name = "_a.schoolhub.example.org.", resource_record_type = "CNAME", resource_record_value = "_v.acm-validations.aws." },
      { domain_name = "school-a.example.net", resource_record_name = "_b.school-a.example.net.", resource_record_type = "CNAME", resource_record_value = "_w.acm-validations.aws." },
    ]
  }
}

variables {
  name_prefix                         = "schoolhub-production"
  environment                         = "production"
  platform_domain                     = "schoolhub.example.org"
  hosted_zone_id                      = "Z0000000000000000000"
  alb_domain_name                     = "alb.me-central-1.elb.amazonaws.com"
  uploads_bucket_regional_domain_name = "uploads.s3.me-central-1.amazonaws.com"
  uploads_bucket_id                   = "uploads"
  custom_domain_aliases               = ["school-a.example.net"]
}

run "cdn_validation_lists_every_name" {
  command = plan

  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
    random        = random
  }

  # ACM gives the apex and its wildcard the same record; the tenant's custom
  # domain has its own, created in the tenant's zone.
  override_resource {
    target          = aws_acm_certificate.this
    override_during = plan
    values = {
      arn = "arn:aws:acm:us-east-1:111111111111:certificate/cdn"
      domain_validation_options = [
        { domain_name = "schoolhub.example.org", resource_record_name = "_a.schoolhub.example.org.", resource_record_type = "CNAME", resource_record_value = "_v.acm-validations.aws." },
        { domain_name = "*.schoolhub.example.org", resource_record_name = "_a.schoolhub.example.org.", resource_record_type = "CNAME", resource_record_value = "_v.acm-validations.aws." },
        { domain_name = "school-a.example.net", resource_record_name = "_b.school-a.example.net.", resource_record_type = "CNAME", resource_record_value = "_w.acm-validations.aws." },
      ]
    }
  }

  assert {
    condition     = toset(aws_acm_certificate_validation.this.validation_record_fqdns) == toset(["_a.schoolhub.example.org", "_b.school-a.example.net"])
    error_message = "Validation must list every record name on the certificate, including the tenant's custom domain."
  }
}

run "alb_origin_sends_origin_header" {
  command = plan

  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
    random        = random
  }

  assert {
    condition = length([
      for o in aws_cloudfront_distribution.this.origin : o
      if o.origin_id == "alb-schoolhub-production" && length([for h in o.custom_header : h if h.name == "X-Origin-Verify" && h.value == random_password.origin_verify["1"].result]) == 1
    ]) == 1
    error_message = "The ALB origin must send X-Origin-Verify with the active secret."
  }

  assert {
    condition     = alltrue([for o in aws_cloudfront_distribution.this.origin : length(o.custom_header) == 0 if o.origin_id != "alb-schoolhub-production"])
    error_message = "The secret must not be sent to any origin but the ALB."
  }

  assert {
    condition     = output.origin_verify_header_name == "X-Origin-Verify" && length(output.origin_verify_header_values) == 1
    error_message = "Outside a rotation the ALB accepts exactly one value."
  }
}

run "rotation_sends_new_and_accepts_both" {
  command = plan

  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
    random        = random
  }

  variables {
    origin_verify_versions       = ["1", "2"]
    origin_verify_active_version = "2"
  }

  assert {
    condition = length([
      for o in aws_cloudfront_distribution.this.origin : o
      if o.origin_id == "alb-schoolhub-production" && length([for h in o.custom_header : h if h.name == "X-Origin-Verify" && h.value == random_password.origin_verify["2"].result]) == 1
    ]) == 1
    error_message = "CloudFront must send the active generation."
  }

  assert {
    condition     = output.origin_verify_header_values == [random_password.origin_verify["1"].result, random_password.origin_verify["2"].result]
    error_message = "Mid-rotation the ALB must accept both generations."
  }
}

run "at_most_two_generations" {
  command = plan

  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
    random        = random
  }

  variables {
    origin_verify_versions = ["1", "2", "3"]
  }

  expect_failures = [var.origin_verify_versions]
}
